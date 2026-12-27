import type { DealPrint } from "./mexc";
import type { Candle, DataStamp } from "./types";
import { TIMEFRAME_SECONDS, type ChartTimeframe } from "./types";

export type PressureStatus = "Aggressive Buying" | "Aggressive Selling" | "Balanced";

export type CvdPoint = {
  time: number;
  delta: number;
  cvd: number;
};

export type CandleTakerVolume = {
  time: number;
  volume: number;
  takerBuyVolume: number;
  takerSellVolume: number;
  delta: number;
  coveredByDeals: boolean;
};

export type VolumeDeltaSnapshot = {
  symbol: string;
  aggressiveBuyVolume: number;
  aggressiveSellVolume: number;
  aggressiveBuyNotional: number;
  aggressiveSellNotional: number;
  netVolumeDelta: number;
  netNotionalDelta: number;
  volumeImbalancePct: number;
  pressure: PressureStatus;
  cvd: number;
  cvdSeries: CvdPoint[];
  candleTaker: CandleTakerVolume[];
  dealCount: number;
  lastDealTime: number | null;
  lastUpdated: string;
  stamp: DataStamp;
  candleStamp: DataStamp;
};

const BUY_PRESSURE_PCT = 12;
const SELL_PRESSURE_PCT = -12;

export function dealTimeMs(time: number) {
  if (!Number.isFinite(time) || time <= 0) return 0;
  return time < 1e12 ? time * 1000 : time;
}

export function pressureFromImbalance(imbalancePct: number): PressureStatus {
  if (imbalancePct >= BUY_PRESSURE_PCT) return "Aggressive Buying";
  if (imbalancePct <= SELL_PRESSURE_PCT) return "Aggressive Selling";
  return "Balanced";
}

export function volumeImbalancePct(buy: number, sell: number) {
  const total = buy + sell;
  if (!(total > 0)) return 0;
  return Number((((buy - sell) / total) * 100).toFixed(4));
}

export function buildCvdSeries(deals: DealPrint[]): CvdPoint[] {
  const ordered = [...deals]
    .filter((deal) => Number.isFinite(deal.volume) && deal.volume > 0)
    .sort((a, b) => dealTimeMs(a.time) - dealTimeMs(b.time));
  let cvd = 0;
  return ordered.map((deal) => {
    const delta = deal.side === "buy" ? deal.volume : -deal.volume;
    cvd += delta;
    return {
      time: dealTimeMs(deal.time),
      delta: Number(delta.toFixed(8)),
      cvd: Number(cvd.toFixed(8)),
    };
  });
}

export function bucketCandleTakerVolume(
  candles: Candle[],
  deals: DealPrint[],
  timeframe: ChartTimeframe,
): CandleTakerVolume[] {
  const stepMs = TIMEFRAME_SECONDS[timeframe] * 1000;
  return candles.map((candle) => {
    const start = candle.time * 1000;
    const end = start + stepMs;
    let takerBuyVolume = 0;
    let takerSellVolume = 0;
    let coveredByDeals = false;
    for (const deal of deals) {
      const time = dealTimeMs(deal.time);
      if (time < start || time >= end) continue;
      coveredByDeals = true;
      if (deal.side === "buy") takerBuyVolume += deal.volume;
      else takerSellVolume += deal.volume;
    }
    return {
      time: candle.time,
      volume: candle.volume,
      takerBuyVolume: Number(takerBuyVolume.toFixed(8)),
      takerSellVolume: Number(takerSellVolume.toFixed(8)),
      delta: Number((takerBuyVolume - takerSellVolume).toFixed(8)),
      coveredByDeals,
    };
  });
}

export function buildVolumeDeltaSnapshot(input: {
  symbol: string;
  deals: DealPrint[];
  candles: Candle[];
  timeframe?: ChartTimeframe;
  fetchedAt: string;
  dealSource: string;
  candleSource: string;
}): VolumeDeltaSnapshot {
  if (!input.deals.length) {
    throw new Error(`MEXC deals returned no prints for ${input.symbol}`);
  }
  let aggressiveBuyVolume = 0;
  let aggressiveSellVolume = 0;
  let aggressiveBuyNotional = 0;
  let aggressiveSellNotional = 0;
  for (const deal of input.deals) {
    if (deal.side === "buy") {
      aggressiveBuyVolume += deal.volume;
      aggressiveBuyNotional += deal.notional;
    } else {
      aggressiveSellVolume += deal.volume;
      aggressiveSellNotional += deal.notional;
    }
  }
  const cvdSeries = buildCvdSeries(input.deals);
  const imbalance = volumeImbalancePct(aggressiveBuyVolume, aggressiveSellVolume);
  const lastDeal = [...input.deals].sort((a, b) => dealTimeMs(b.time) - dealTimeMs(a.time))[0];
  return {
    symbol: input.symbol,
    aggressiveBuyVolume: Number(aggressiveBuyVolume.toFixed(8)),
    aggressiveSellVolume: Number(aggressiveSellVolume.toFixed(8)),
    aggressiveBuyNotional: Number(aggressiveBuyNotional.toFixed(4)),
    aggressiveSellNotional: Number(aggressiveSellNotional.toFixed(4)),
    netVolumeDelta: Number((aggressiveBuyVolume - aggressiveSellVolume).toFixed(8)),
    netNotionalDelta: Number((aggressiveBuyNotional - aggressiveSellNotional).toFixed(4)),
    volumeImbalancePct: imbalance,
    pressure: pressureFromImbalance(imbalance),
    cvd: cvdSeries.at(-1)?.cvd ?? 0,
    cvdSeries,
    candleTaker: bucketCandleTakerVolume(input.candles, input.deals, input.timeframe ?? "15m"),
    dealCount: input.deals.length,
    lastDealTime: lastDeal ? dealTimeMs(lastDeal.time) : null,
    lastUpdated: input.fetchedAt,
    stamp: {
      kind: "exchange",
      source: input.dealSource,
      fetchedAt: input.fetchedAt,
    },
    candleStamp: {
      kind: "inferred",
      source: input.candleSource,
      fetchedAt: input.fetchedAt,
    },
  };
}
