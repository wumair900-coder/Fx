import { mapLimit, readCache, readDiskCache, withInflight, writeCache } from "./cache";
import { analyzeCandles } from "./engine";
import { getContractDetails, getKlines, getTickers, isActiveContract, isActiveUsdtPerpetual } from "./mexc";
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
    throw new Error(`Unknown MEXC futures contract ${symbol}`);
  }
  const klines = await getKlines(symbol, timeframe, 280);
  const source = worseSource(market.meta.source, klines.meta.source);
  const signal = analyzeCandles({
    symbol,
    displayName: detail.displayNameEn || symbol,
    candles: klines.data,
    ticker,
    detail,
    timeframe,
    source,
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
      error: market.meta.error || klines.meta.error,
      live: source === "live",
    },
  };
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
  return `daily:v5:${timeframe}`;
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
    const liquid = market.listings.filter((l) => l.amount24 >= 3_000_000).slice(0, 80);
    const universe = [...liquid];

    const analyzeUniverse = async (relaxed: boolean) =>
      mapLimit(universe, 4, async (listing) => {
        try {
          return await analyzeSymbol(listing.symbol, timeframe, market, relaxed);
        } catch {
          return { signal: null, meta: market.meta, listing };
        }
      });

    let analyzed = await analyzeUniverse(false);
    const picked = analyzed
      .map((row) => row.signal)
      .filter((s): s is Signal => Boolean(s));
    if (picked.length < 10) {
      const relaxed = await analyzeUniverse(true);
      const seen = new Set(picked.map((s) => `${s.symbol}:${s.direction}`));
      for (const row of relaxed) {
        if (!row.signal) continue;
        const key = `${row.signal.symbol}:${row.signal.direction}`;
        if (seen.has(key)) continue;
        picked.push(row.signal);
        seen.add(key);
      }
      analyzed = [...analyzed, ...relaxed];
    }

    const signals = picked
      .sort(
        (a, b) =>
          (b.confluence ?? b.confidence) - (a.confluence ?? a.confidence) ||
          b.rr - a.rr ||
          Math.abs(b.change24h) - Math.abs(a.change24h),
      )
      .slice(0, 10);

    const source = analyzed.reduce<DataSource>(
      (acc, row) => worseSource(acc, row.meta.source),
      market.meta.source,
    );
    const meta: SourceMeta = {
      source: force && source === "cached" ? market.meta.source : source,
      fetchedAt: new Date().toISOString(),
      stale: source !== "live",
      error: market.meta.error,
      live: source === "live",
    };
    const payload = { signals, meta, scanned: universe.length, overview: market.overview };
    if (signals.length) {
      writeCache(cacheKey, payload, 90_000);
      return payload;
    }
    const fallback = await readDailyFallback(cacheKey, "Daily scan returned no MEXC candle signals");
    return fallback ?? payload;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Daily scan failed";
    const fallback = await readDailyFallback(cacheKey, message);
    if (fallback) return fallback;
    throw error;
  }
}
