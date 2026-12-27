import { mapLimit } from "./cache";
import { buildAnalystReport } from "./analyst";
import { buildDerivativesSnapshot } from "./derivatives";
import { getKlines, getOrderBook, getRecentDeals } from "./mexc";
import { getMarketSnapshot } from "./market";
import { buildScannerSnapshot, stampFromMeta } from "./scanner";
import { buildWhaleAlerts } from "./smartMoney";
import { loadDbSummary, listHistory } from "./store";
import type {
  AnalystReport,
  DashboardSnapshot,
  DataStamp,
  DerivativesSnapshot,
  ScannerSnapshot,
  SourceMeta,
  WhaleSnapshot,
} from "./types";

function inferredStamp(fetchedAt: string, source: string): DataStamp {
  return { kind: "inferred", source, fetchedAt };
}

async function loadMicrostructure(symbols: string[], details: Array<{ symbol: string; contractSize?: number }> = []) {
  const dealsBySymbol: Record<string, Awaited<ReturnType<typeof getRecentDeals>>> = {};
  const books: Record<string, Awaited<ReturnType<typeof getOrderBook>> | null> = {};
  const candles: Record<string, Awaited<ReturnType<typeof getKlines>>["data"]> = {};
  await mapLimit(symbols, 4, async (symbol) => {
    const size = details.find((item) => item.symbol === symbol)?.contractSize;
    try {
      dealsBySymbol[symbol] = await getRecentDeals(symbol, size);
    } catch {
      dealsBySymbol[symbol] = [];
    }
    try {
      books[symbol] = await getOrderBook(symbol, size);
    } catch {
      books[symbol] = null;
    }
    try {
      candles[symbol] = (await getKlines(symbol, "15m", 80)).data;
    } catch {
      candles[symbol] = [];
    }
  });
  return { dealsBySymbol, books, candles };
}

export async function loadScanner(): Promise<{ scanner: ScannerSnapshot; meta: SourceMeta }> {
  const market = await getMarketSnapshot("usdt");
  return {
    scanner: buildScannerSnapshot(market.listings, market.meta, market.overview.usdtPerpetuals),
    meta: market.meta,
  };
}

export async function loadWhales(): Promise<{ whales: WhaleSnapshot; meta: SourceMeta }> {
  const market = await getMarketSnapshot("usdt");
  const symbols = [
    "BTC_USDT",
    "ETH_USDT",
    ...market.listings.slice(0, 10).map((item) => item.symbol),
  ].filter((symbol, index, all) => all.indexOf(symbol) === index);
  const micro = await loadMicrostructure(symbols, market.details);
  const exchangeStamp = stampFromMeta(market.meta, "MEXC Futures deals and depth");
  const inferred = inferredStamp(market.meta.fetchedAt, "Inferred from MEXC candles, deals, and depth");
  const alerts = symbols.flatMap((symbol) => {
    const listing = market.listings.find((item) => item.symbol === symbol);
    return buildWhaleAlerts({
      symbol,
      deals: micro.dealsBySymbol[symbol] ?? [],
      book: micro.books[symbol] ?? null,
      candles: micro.candles[symbol] ?? [],
      amount24: listing?.amount24 ?? 0,
      exchangeStamp,
      inferredStamp: inferred,
    });
  });
  return {
    whales: {
      alerts: alerts.slice(0, 40),
      lastUpdated: new Date().toISOString(),
      stamp: exchangeStamp,
    },
    meta: market.meta,
  };
}

export async function loadDerivatives(): Promise<{ derivatives: DerivativesSnapshot; meta: SourceMeta }> {
  const market = await getMarketSnapshot("usdt");
  const symbols = ["BTC_USDT", "ETH_USDT", ...market.listings.slice(0, 24).map((item) => item.symbol)].filter(
    (symbol, index, all) => all.indexOf(symbol) === index,
  );
  const micro = await loadMicrostructure(symbols, market.details);
  return {
    derivatives: buildDerivativesSnapshot({
      listings: market.listings,
      meta: market.meta,
      dealsBySymbol: micro.dealsBySymbol,
      dealStamp: stampFromMeta(market.meta, "MEXC Futures taker deals"),
    }),
    meta: market.meta,
  };
}

export async function loadAnalyst(): Promise<{ analyst: AnalystReport; meta: SourceMeta }> {
  const market = await getMarketSnapshot("usdt");
  const [btc, eth] = await Promise.all([getKlines("BTC_USDT", "1h", 120), getKlines("ETH_USDT", "1h", 120)]);
  const source = market.meta.source === "live" && btc.meta.source === "live" && eth.meta.source === "live" ? market.meta : btc.meta;
  return {
    analyst: buildAnalystReport({
      listings: market.listings,
      btcCandles: btc.data,
      ethCandles: eth.data,
      stamp: stampFromMeta(source, "MEXC BTC/ETH tickers and 1h klines"),
    }),
    meta: market.meta,
  };
}

export async function loadDashboard(): Promise<{ dashboard: DashboardSnapshot; meta: SourceMeta }> {
  const [scannerPack, whalePack, derivPack, history, summary] = await Promise.all([
    loadScanner(),
    loadWhales().catch(() => null),
    loadDerivatives().catch(() => null),
    listHistory().catch(() => null),
    loadDbSummary().catch(() => null),
  ]);
  const signals = history?.signals ?? [];
  const open = signals.filter((item) => ["ACTIVE", "OPEN", "TP1_HIT", "TP2_HIT"].includes(String(item.status || "ACTIVE")));
  const topPerforming = [...signals]
    .sort((a, b) => (b.pnlPercent ?? 0) - (a.pnlPercent ?? 0))
    .slice(0, 5)
    .map((item) => ({
      id: item.id,
      symbol: item.symbol,
      direction: item.direction,
      pnlPercent: item.pnlPercent ?? 0,
      status: String(item.status || "ACTIVE"),
    }));
  const btc = scannerPack.scanner.highVolume.find((row) => row.symbol === "BTC_USDT")
    ?? scannerPack.scanner.topGainers.find((row) => row.symbol === "BTC_USDT");
  const eth = scannerPack.scanner.highVolume.find((row) => row.symbol === "ETH_USDT")
    ?? scannerPack.scanner.topGainers.find((row) => row.symbol === "ETH_USDT");
  const market = await getMarketSnapshot("usdt");
  const btcListing = market.listings.find((item) => item.symbol === "BTC_USDT");
  const ethListing = market.listings.find((item) => item.symbol === "ETH_USDT");
  const sentimentRow = derivPack?.derivatives.rows.find((row) => row.symbol === "BTC_USDT");
  const alerts = [
    ...(whalePack?.whales.alerts ?? []).slice(0, 6).map((alert) => ({
      id: alert.id,
      title: alert.title,
      detail: alert.detail,
      stamp: alert.stamp,
    })),
    ...(derivPack?.derivatives.rows ?? [])
      .filter((row) => row.squeeze)
      .slice(0, 4)
      .map((row) => ({
        id: `${row.symbol}-squeeze`,
        title: `${row.squeeze === "long_squeeze_risk" ? "Long squeeze risk" : "Short squeeze risk"} · ${row.symbol}`,
        detail: row.squeezeNote || "Squeeze risk inferred from funding, open interest, and price.",
        stamp: inferredStamp(derivPack?.derivatives.lastUpdated || scannerPack.scanner.lastUpdated, "Inferred squeeze model"),
      })),
  ];
  const { ingestMarketAlerts } = await import("./alerts");
  await ingestMarketAlerts({
    whales: (whalePack?.whales.alerts ?? []).slice(0, 8).map((alert) => ({
      id: alert.id,
      symbol: alert.symbol,
      title: alert.title,
      detail: alert.detail,
    })),
    highVolume: scannerPack.scanner.highVolume.slice(0, 5).map((row) => ({
      symbol: row.symbol,
      amount24: row.amount24,
    })),
    breakouts: scannerPack.scanner.suddenMoves.slice(0, 5).map((row) => ({
      symbol: row.symbol,
      change24h: row.change24h,
      lastPrice: row.lastPrice,
    })),
    funding: (derivPack?.derivatives.rows ?? [])
      .filter((row) => Math.abs(row.fundingRate) >= 0.0005)
      .slice(0, 8)
      .map((row) => ({ symbol: row.symbol, fundingRate: row.fundingRate })),
  }).catch((error) => {
    console.error("Market alert ingest failed", error);
  });
  return {
    dashboard: {
      totalActiveSignals: summary?.active ?? open.length,
      activeLong: open.filter((item) => item.direction === "LONG").length,
      activeShort: open.filter((item) => item.direction === "SHORT").length,
      tpHits: summary?.tpHits ?? 0,
      slHits: summary?.slHits ?? 0,
      winRate: summary?.winRate ?? 0,
      topVolume: scannerPack.scanner.highVolume.slice(0, 8),
      topPerforming,
      sentiment: {
        bullishRatio: market.overview.bullishRatio,
        longPct: sentimentRow?.longPct ?? null,
        shortPct: sentimentRow?.shortPct ?? null,
        stamp: sentimentRow?.sentimentStamp ?? stampFromMeta(market.meta, "MEXC 24h breadth"),
      },
      whaleActivity: whalePack?.whales.alerts.slice(0, 6) ?? [],
      btcPrice: btcListing?.lastPrice ?? btc?.lastPrice ?? null,
      ethPrice: ethListing?.lastPrice ?? eth?.lastPrice ?? null,
      recentAlerts: alerts.slice(0, 8),
      lastUpdated: new Date().toISOString(),
      stamp: scannerPack.scanner.stamp,
    },
    meta: scannerPack.meta,
  };
}
