import { getAppSettings, scannerRulesFromSettings } from "./settings";
import { mapLimit, readCache, readDiskCache, withInflight, writeCache } from "./cache";
import { MIN_CONFLUENCE_SCORE } from "../config/trading";
import { analyzeCandles, displaySignalStatus, recommendedLeverage, trendFromEmas } from "./engine";
import {
  getContractDetails,
  getKlines,
  getOrderBook,
  getRecentDeals,
  getTickers,
  isActiveContract,
  isActiveUsdtPerpetual,
  summarizeWhaleFlow,
} from "./mexc";
import type {
  ContractDetail,
  DataSource,
  Direction,
  Listing,
  MarketOverview,
  Signal,
  SourceMeta,
  Ticker,
  Timeframe,
} from "./types";
import { EXPECTED_DURATION } from "./types";

export type MarketSnapshot = {
  details: ContractDetail[];
  tickers: Ticker[];
  listings: Listing[];
  overview: MarketOverview;
  meta: SourceMeta;
};

function worseSource(a: DataSource, b: DataSource): DataSource {
  const rank = { live: 0, cached: 1, fallback: 2 };
  return rank[a] >= rank[b] ? a : b;
}

function combineMeta(a: SourceMeta, b: SourceMeta): SourceMeta {
  const source = worseSource(a.source, b.source);
  return {
    source,
    fetchedAt: a.fetchedAt > b.fetchedAt ? a.fetchedAt : b.fetchedAt,
    stale: source !== "live",
    error: a.error || b.error,
    live: source === "live",
  };
}

export async function getMarketSnapshot(scope: "usdt" | "all" = "usdt"): Promise<MarketSnapshot> {
  const [detailsRes, tickersRes] = await Promise.all([getContractDetails(), getTickers()]);
  const tickerMap = new Map(tickersRes.data.map((t) => [t.symbol, t]));
  const active = detailsRes.data.filter(scope === "usdt" ? isActiveUsdtPerpetual : isActiveContract);
  const listings: Listing[] = [];
  for (const detail of active) {
    const ticker = tickerMap.get(detail.symbol);
    if (!ticker || !Number.isFinite(ticker.lastPrice) || ticker.lastPrice <= 0) continue;
    listings.push({
      symbol: detail.symbol,
      displayName: detail.displayNameEn || detail.symbol,
      baseCoin: detail.baseCoin,
      quoteCoin: detail.quoteCoin,
      settleCoin: detail.settleCoin,
      lastPrice: ticker.lastPrice,
      change24h: ticker.riseFallRate,
      volume24: ticker.volume24,
      amount24: ticker.amount24,
      high24: ticker.high24Price,
      low24: ticker.lower24Price,
      fundingRate: ticker.fundingRate,
      holdVol: Number(ticker.holdVol ?? 0),
      isNew: Boolean(detail.isNew),
      isHot: Boolean(detail.isHot),
      maxLeverage: detail.maxLeverage,
      priceScale: detail.priceScale,
      createTime: detail.createTime,
      bias: null,
      confidence: null,
    });
  }
  listings.sort((a, b) => b.amount24 - a.amount24);

  const tradable = listings.filter((l) => l.amount24 > 0);
  const bullish = tradable.filter((l) => l.change24h > 0).length;
  const bearish = tradable.filter((l) => l.change24h < 0).length;
  const unchanged = tradable.length - bullish - bearish;
  const byChange = [...tradable].sort((a, b) => b.change24h - a.change24h);
  const overview: MarketOverview = {
    pairsDetected: listings.length,
    usdtPerpetuals: detailsRes.data.filter(isActiveUsdtPerpetual).length,
    bullish,
    bearish,
    unchanged,
    bullishRatio: tradable.length ? bullish / tradable.length : 0,
    topGainer: byChange[0]
      ? { symbol: byChange[0].symbol, change24h: byChange[0].change24h, lastPrice: byChange[0].lastPrice }
      : null,
    topLoser: byChange.length
      ? {
          symbol: byChange[byChange.length - 1].symbol,
          change24h: byChange[byChange.length - 1].change24h,
          lastPrice: byChange[byChange.length - 1].lastPrice,
        }
      : null,
    lastUpdated: new Date().toISOString(),
  };

  return {
    details: detailsRes.data,
    tickers: tickersRes.data,
    listings,
    overview,
    meta: combineMeta(detailsRes.meta, tickersRes.meta),
  };
}

export async function analyzeSymbol(
  symbol: string,
  timeframe: Timeframe,
  snapshot?: MarketSnapshot,
  relaxed = false,
): Promise<{ signal: Signal | null; meta: SourceMeta; listing: Listing | null }> {
  const market = snapshot ?? (await getMarketSnapshot("all"));
  const detail = market.details.find((d) => d.symbol === symbol);
  const ticker = market.tickers.find((t) => t.symbol === symbol);
  const listing = market.listings.find((l) => l.symbol === symbol) ?? null;
  if (!detail || !ticker) {
    return {
      signal: null,
      listing,
      meta: {
        source: market.meta.source,
        fetchedAt: market.meta.fetchedAt,
        stale: market.meta.stale,
        error: `Unknown MEXC futures contract ${symbol}`,
        live: market.meta.live,
      },
    };
  }
  const settings = await getAppSettings();
  try {
    const [klines, higher, book, deals] = await Promise.all([
      getKlines(symbol, timeframe, 280),
      getKlines(symbol, "4h", 120),
      getOrderBook(symbol, detail.contractSize),
      getRecentDeals(symbol, detail.contractSize),
    ]);
    if (klines.meta.source === "fallback" || higher.meta.source === "fallback" || !klines.data.length || !higher.data.length) {
      return {
        signal: null,
        listing,
        meta: {
          source: market.meta.source,
          fetchedAt: klines.meta.fetchedAt,
          stale: market.meta.stale,
          error: klines.meta.error || higher.meta.error || `MEXC kline returned no candles for ${symbol}`,
          live: market.meta.live,
        },
      };
    }
    const source = market.meta.source;
    const signal = analyzeCandles({
      symbol,
      displayName: detail.displayNameEn || symbol,
      candles: klines.data,
      higherTimeframeCandles: higher.data,
      ticker,
      detail,
      timeframe,
      source,
      book,
      whales: summarizeWhaleFlow(deals, 1),
      rules: scannerRulesFromSettings(settings),
      relaxed,
    });
    if (signal) {
      writeCache(`bias:${symbol}:${timeframe}`, { bias: signal.direction, confidence: signal.confidence }, 120_000);
    }
    return {
      signal,
      listing,
      meta: {
        source,
        fetchedAt: klines.meta.fetchedAt,
        stale: source !== "live",
        error: market.meta.error,
        live: source === "live",
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : `Scan failed for ${symbol}`;
    return {
      signal: null,
      listing,
      meta: {
        source: market.meta.source,
        fetchedAt: market.meta.fetchedAt,
        stale: market.meta.stale,
        error: message,
        live: market.meta.live,
      },
    };
  }
}

export async function attachLiveMarket(signals: Signal[]): Promise<Signal[]> {
  if (!signals.length) return signals;
  try {
    const market = await getMarketSnapshot("all");
    return signals.map((signal) => {
      const ticker = market.tickers.find((item) => item.symbol === signal.symbol);
      const listing = market.listings.find((item) => item.symbol === signal.symbol);
      if (!ticker) return signal;
      return {
        ...signal,
        lastPrice: ticker.lastPrice,
        currentPrice: ticker.lastPrice,
        change24h: ticker.riseFallRate,
        amount24: listing?.amount24 ?? ticker.amount24,
        volume24: listing?.volume24 ?? ticker.volume24,
        fundingRate: ticker.fundingRate,
        analysis: signal.analysis || (signal.reasons || []).join(". "),
        expectedDuration: signal.expectedDuration || EXPECTED_DURATION[signal.timeframe],
        displayStatus: displaySignalStatus(signal.status),
        trendDirection:
          signal.trendDirection ||
          trendFromEmas(
            ticker.lastPrice,
            signal.indicators?.ema9 ?? ticker.lastPrice,
            signal.indicators?.ema21 ?? ticker.lastPrice,
            signal.indicators?.ema50 ?? ticker.lastPrice,
          ),
        recommendedLeverage:
          signal.recommendedLeverage ||
          recommendedLeverage(
            signal.indicators?.atr14 && ticker.lastPrice ? (signal.indicators.atr14 / ticker.lastPrice) * 100 : 1,
            signal.leverageMax || 20,
          ),
      };
    });
  } catch {
    return signals;
  }
}

export async function attachChartCandles(signals: Signal[]): Promise<Signal[]> {
  return mapLimit(signals, 3, async (signal) => {
    try {
      const klines = await getKlines(signal.symbol, signal.timeframe, 280);
      return {
        ...signal,
        candles: klines.data.slice(-160),
        chartSource: klines.meta.source,
      };
    } catch {
      return signal;
    }
  });
}

export async function attachBiases(listings: Listing[], timeframe: Timeframe, limit = 40) {
  const targets = listings.slice(0, limit);
  await mapLimit(targets, 5, async (listing) => {
    const cached = readCache<{ bias: Direction; confidence: number }>(`bias:${listing.symbol}:${timeframe}`);
    if (cached?.fresh) {
      listing.bias = cached.value.bias;
      listing.confidence = cached.value.confidence;
      return;
    }
    try {
      const result = await analyzeSymbol(listing.symbol, timeframe);
      listing.bias = result.signal?.direction ?? null;
      listing.confidence = result.signal?.confidence ?? null;
    } catch {
      listing.bias = null;
      listing.confidence = null;
    }
  });
}

type DailyPayload = { signals: Signal[]; meta: SourceMeta; scanned: number; overview: MarketOverview };

function dailyCacheKey(timeframe: Timeframe) {
  return `daily:v7:${timeframe}`;
}

function rangePct(listing: Listing) {
  if (!listing.lastPrice) return 0;
  return ((listing.high24 - listing.low24) / listing.lastPrice) * 100;
}

function activityScore(listing: Listing, maxAmount: number) {
  const volumePart = Math.log10(Math.max(listing.amount24, 1)) / Math.log10(Math.max(maxAmount, 10));
  const movePart = Math.min(1, Math.abs(listing.change24h) / 0.08);
  const rangePart = Math.min(1, rangePct(listing) / 12);
  return Number((volumePart * 45 + movePart * 30 + rangePart * 25).toFixed(2));
}

function selectActiveUniverse(listings: Listing[], relaxed: boolean, minVolume: number) {
  const liquid = [...listings].sort((a, b) => b.amount24 - a.amount24).slice(0, 80);
  const floor = minVolume;
  const minMove = relaxed ? 0.012 : 0.02;
  const minRange = relaxed ? 1.6 : 2.8;
  let active = liquid.filter(
    (listing) => listing.amount24 >= floor && (Math.abs(listing.change24h) >= minMove || rangePct(listing) >= minRange),
  );
  if (active.length < 16) {
    active = liquid.filter((listing) => listing.amount24 >= (relaxed ? 1_500_000 : 3_000_000)).slice(0, 40);
  }
  const maxAmount = active[0]?.amount24 || liquid[0]?.amount24 || 1;
  return active
    .map((listing) => ({ listing, score: activityScore(listing, maxAmount) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 36)
    .map((row) => row.listing);
}

function withActivity(signal: Signal, listing: Listing | null, maxAmount: number): Signal {
  if (!listing) return signal;
  const range24h = rangePct(listing);
  const highVolume = listing.amount24 >= 8_000_000;
  const fastMover = Math.abs(listing.change24h) >= 0.025 || range24h >= 4;
  const volumeSurge = (signal.indicators?.volumeRatio || 0) >= 1.25;
  return {
    ...signal,
    amount24: listing.amount24,
    volume24: listing.volume24,
    range24h,
    activityScore: activityScore(listing, maxAmount),
    highVolume,
    fastMover,
    volumeSurge,
  };
}

async function readDailyFallback(cacheKey: string, error: string | null): Promise<DailyPayload | null> {
  const memory = readCache<DailyPayload>(cacheKey);
  if (memory?.value.signals.length) {
    return {
      ...memory.value,
      meta: {
        source: "fallback",
        fetchedAt: new Date(memory.storedAt).toISOString(),
        stale: true,
        error,
        live: false,
      },
    };
  }
  const disk = await readDiskCache<DailyPayload>(cacheKey);
  if (disk?.value.signals.length) {
    writeCache(cacheKey, disk.value, 30_000);
    return {
      ...disk.value,
      meta: {
        source: "fallback",
        fetchedAt: new Date(disk.storedAt).toISOString(),
        stale: true,
        error,
        live: false,
      },
    };
  }
  return null;
}

export async function scanDailySignals(timeframe: Timeframe, force = false) {
  const cacheKey = dailyCacheKey(timeframe);
  if (!force) {
    const cached = readCache<DailyPayload>(cacheKey);
    if (cached?.fresh && cached.value.signals.length) {
      return { ...cached.value, meta: { ...cached.value.meta, source: "cached" as const, live: false, stale: true } };
    }
  }

  return withInflight(`scan:${cacheKey}:${force ? "1" : "0"}`, () => runDailyScan(timeframe, force, cacheKey));
}

async function runDailyScan(timeframe: Timeframe, force: boolean, cacheKey: string) {
  if (!force) {
    const cached = readCache<DailyPayload>(cacheKey);
    if (cached?.fresh && cached.value.signals.length) {
      return { ...cached.value, meta: { ...cached.value.meta, source: "cached" as const, live: false, stale: true } };
    }
  }

  try {
    const market = await getMarketSnapshot("usdt");
    const settings = await getAppSettings();
    const universe = selectActiveUniverse(market.listings, false, settings.minVolume24hUsdt);
    const maxAmount = universe[0]?.amount24 || market.listings[0]?.amount24 || 1;

    const analyzeUniverse = async (listings: Listing[], relaxed: boolean) =>
      mapLimit(listings, 4, async (listing) => {
        try {
          const result = await analyzeSymbol(listing.symbol, timeframe, market, relaxed);
          if (result.meta.error && !result.signal) {
            scanErrors.push(`${listing.symbol}: ${result.meta.error}`);
          }
          return {
            ...result,
            listing,
            signal: result.signal ? withActivity(result.signal, listing, maxAmount) : null,
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : `Scan failed for ${listing.symbol}`;
          scanErrors.push(`${listing.symbol}: ${message}`);
          return { signal: null, meta: market.meta, listing };
        }
      });

    const scanErrors: string[] = [];
    const analyzed = await analyzeUniverse(universe, false);
    if (scanErrors.length) {
      console.error(`Skipped ${scanErrors.length} pairs during ${timeframe} scan: ${scanErrors.slice(0, 5).join("; ")}`);
    }
    const picked = analyzed
      .map((row) => row.signal)
      .filter((s): s is Signal => s != null && (s.score ?? s.confidence) >= MIN_CONFLUENCE_SCORE);
    const signals = picked
      .sort(
        (a, b) =>
          ((b.confluence ?? b.confidence) * 0.62 + (b.activityScore ?? 0) * 0.38) -
            ((a.confluence ?? a.confidence) * 0.62 + (a.activityScore ?? 0) * 0.38) ||
          (b.activityScore ?? 0) - (a.activityScore ?? 0) ||
          b.rr - a.rr,
      )
      .slice(0, 40);

    const source = market.meta.source;
    const meta: SourceMeta = {
      source: force && source === "cached" ? market.meta.source : source,
      fetchedAt: new Date().toISOString(),
      stale: source !== "live",
      error: market.meta.error,
      live: source === "live",
    };
    const payload = { signals, meta, scanned: universe.length, overview: market.overview };
    writeCache(cacheKey, payload, 90_000);
    return payload;
  } catch (error) {
    throw error instanceof Error ? error : new Error("Daily scan failed");
  }
}
