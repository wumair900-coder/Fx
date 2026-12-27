import { readCache, writeCache } from "./cache";
import { liquidationPrice } from "./leverage";
import type { DealPrint } from "./mexc";
import type { DataStamp, DerivativesRow, DerivativesSnapshot, Listing, SourceMeta } from "./types";
import { stampFromMeta } from "./scanner";

const PREV_OI_KEY = "derivatives:prev-oi";

type PrevOi = { at: number; values: Record<string, number> };

export function takerSentiment(deals: DealPrint[]) {
  let buy = 0;
  let sell = 0;
  for (const deal of deals) {
    if (deal.side === "buy") buy += deal.notional;
    else sell += deal.notional;
  }
  const total = buy + sell;
  if (!(total > 0)) return { longPct: null, shortPct: null, ratio: null };
  const longPct = (buy / total) * 100;
  const shortPct = (sell / total) * 100;
  return { longPct, shortPct, ratio: sell > 0 ? buy / sell : null };
}

export function estimatedLiquidationZones(price: number, leverages = [5, 10, 20, 50]) {
  return leverages.map((leverage) => ({
    leverage,
    longLiq: liquidationPrice("LONG", price, leverage),
    shortLiq: liquidationPrice("SHORT", price, leverage),
  }));
}

export function squeezeSignal(input: {
  fundingRate: number;
  holdVolChangePct: number | null;
  change24h: number;
}): { squeeze: DerivativesRow["squeeze"]; note: string | null } {
  const oiRising = (input.holdVolChangePct ?? 0) > 1.5;
  if (input.fundingRate >= 0.0003 && oiRising && input.change24h > 0.02) {
    return {
      squeeze: "long_squeeze_risk",
      note: "Positive funding, rising open interest, and an advancing price can crowd longs. This squeeze risk is inferred from MEXC funding, holdVol, and price.",
    };
  }
  if (input.fundingRate <= -0.0003 && oiRising && input.change24h < -0.02) {
    return {
      squeeze: "short_squeeze_risk",
      note: "Negative funding, rising open interest, and a declining price can crowd shorts. This squeeze risk is inferred from MEXC funding, holdVol, and price.",
    };
  }
  return { squeeze: null, note: null };
}

export function buildDerivativesSnapshot(input: {
  listings: Listing[];
  meta: SourceMeta;
  dealsBySymbol: Record<string, DealPrint[]>;
  dealStamp: DataStamp;
}): DerivativesSnapshot {
  const prev = readCache<PrevOi>(PREV_OI_KEY)?.value;
  const next: Record<string, number> = { ...(prev?.values ?? {}) };
  const focus = [...input.listings].sort((a, b) => b.amount24 - a.amount24).slice(0, 24);
  const rows: DerivativesRow[] = focus.map((listing) => {
    next[listing.symbol] = listing.holdVol ?? 0;
    const previous = prev?.values[listing.symbol];
    const aged = prev ? Date.now() - prev.at >= 15_000 : false;
    const holdVolChangePct =
      aged && previous && previous > 0 ? (((listing.holdVol ?? 0) - previous) / previous) * 100 : null;
    const deals = input.dealsBySymbol[listing.symbol] ?? [];
    const sentiment = takerSentiment(deals);
    const squeeze = squeezeSignal({
      fundingRate: listing.fundingRate,
      holdVolChangePct,
      change24h: listing.change24h,
    });
    return {
      symbol: listing.symbol,
      lastPrice: listing.lastPrice,
      holdVol: listing.holdVol ?? 0,
      holdVolChangePct,
      fundingRate: listing.fundingRate,
      longPct: sentiment.longPct,
      shortPct: sentiment.shortPct,
      longShortRatio: sentiment.ratio,
      sentimentStamp: deals.length
        ? input.dealStamp
        : {
            kind: "exchange",
            source: "MEXC taker flow unavailable for this pair",
            fetchedAt: input.meta.fetchedAt,
          },
      liquidationZones: estimatedLiquidationZones(listing.lastPrice),
      squeeze: squeeze.squeeze,
      squeezeNote: squeeze.note,
    };
  });
  if (!prev || Date.now() - prev.at >= 60_000) {
    writeCache(PREV_OI_KEY, { at: Date.now(), values: next }, 15 * 60_000);
  }
  return {
    rows,
    lastUpdated: new Date().toISOString(),
    oiStamp: stampFromMeta(input.meta, "MEXC holdVol open interest"),
    fundingStamp: stampFromMeta(input.meta, "MEXC fundingRate"),
  };
}
