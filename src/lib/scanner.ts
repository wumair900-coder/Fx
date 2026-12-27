import { readCache, writeCache } from "./cache";
import type { DataStamp, Listing, ScannerRow, ScannerSnapshot, SourceMeta } from "./types";

const PREV_KEY = "scanner:prev-amounts";

type PrevTape = Record<string, { amount24: number; lastPrice: number }>;

function rangePct(listing: Listing) {
  if (!listing.lastPrice) return 0;
  return ((listing.high24 - listing.low24) / listing.lastPrice) * 100;
}

function toRow(listing: Listing, prev: PrevTape | null): ScannerRow {
  const previous = prev?.[listing.symbol];
  const volumeChangePct =
    previous && previous.amount24 > 0 ? ((listing.amount24 - previous.amount24) / previous.amount24) * 100 : null;
  return {
    symbol: listing.symbol,
    lastPrice: listing.lastPrice,
    change24h: listing.change24h,
    amount24: listing.amount24,
    holdVol: listing.holdVol ?? 0,
    fundingRate: listing.fundingRate,
    high24: listing.high24,
    low24: listing.low24,
    rangePct: rangePct(listing),
    volumeChangePct,
    priceScale: listing.priceScale,
  };
}

export function stampFromMeta(meta: SourceMeta, label: string): DataStamp {
  return {
    kind: "exchange",
    source: `${label} · ${meta.source === "live" ? "Live MEXC REST" : meta.source === "cached" ? "Cached MEXC REST" : "Fallback MEXC cache"}`,
    fetchedAt: meta.fetchedAt,
  };
}

export function buildScannerSnapshot(listings: Listing[], meta: SourceMeta, usdtPerpetuals: number): ScannerSnapshot {
  const prev = readCache<PrevTape>(PREV_KEY)?.value ?? null;
  const rows = listings.filter((item) => item.lastPrice > 0).map((item) => toRow(item, prev));
  const nextPrev: PrevTape = {};
  for (const listing of listings) {
    nextPrev[listing.symbol] = { amount24: listing.amount24, lastPrice: listing.lastPrice };
  }
  writeCache(PREV_KEY, nextPrev, 10 * 60_000);

  const byVolume = [...rows].sort((a, b) => b.amount24 - a.amount24);
  const highVolume = byVolume.filter((row) => row.amount24 >= 10_000_000).slice(0, 20);
  const volumeSpikes = rows
    .filter((row) => (row.volumeChangePct != null && row.volumeChangePct >= 8) || row.amount24 >= 50_000_000)
    .sort((a, b) => (b.volumeChangePct ?? 0) - (a.volumeChangePct ?? 0) || b.amount24 - a.amount24)
    .slice(0, 20);
  const topGainers = [...rows].sort((a, b) => b.change24h - a.change24h).slice(0, 15);
  const topLosers = [...rows].sort((a, b) => a.change24h - b.change24h).slice(0, 15);
  const suddenMoves = rows
    .filter((row) => Math.abs(row.change24h) >= 0.04)
    .sort((a, b) => Math.abs(b.change24h) - Math.abs(a.change24h))
    .slice(0, 20);
  const volatility = [...rows].sort((a, b) => b.rangePct - a.rangePct).slice(0, 20);

  return {
    usdtPerpetuals,
    pairsDetected: listings.length,
    highVolume: highVolume.length ? highVolume : byVolume.slice(0, 20),
    volumeSpikes,
    topGainers,
    topLosers,
    suddenMoves,
    volatility,
    lastUpdated: new Date().toISOString(),
    stamp: stampFromMeta(meta, "MEXC Futures tickers"),
  };
}

export function applyLiveTickerPatch(
  snapshot: ScannerSnapshot,
  live: Record<string, { lastPrice?: number; change24h?: number; amount24?: number }>,
): ScannerSnapshot {
  const patch = (rows: ScannerRow[]) =>
    rows.map((row) => {
      const tick = live[row.symbol];
      if (!tick) return row;
      return {
        ...row,
        lastPrice: Number.isFinite(tick.lastPrice) ? Number(tick.lastPrice) : row.lastPrice,
        change24h: Number.isFinite(tick.change24h) ? Number(tick.change24h) : row.change24h,
        amount24: Number.isFinite(tick.amount24) ? Number(tick.amount24) : row.amount24,
      };
    });
  return {
    ...snapshot,
    highVolume: patch(snapshot.highVolume),
    volumeSpikes: patch(snapshot.volumeSpikes),
    topGainers: patch(snapshot.topGainers),
    topLosers: patch(snapshot.topLosers),
    suddenMoves: patch(snapshot.suddenMoves),
    volatility: patch(snapshot.volatility),
    lastUpdated: new Date().toISOString(),
  };
}
