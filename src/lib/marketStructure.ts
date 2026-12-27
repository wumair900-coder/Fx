import { supportResistance } from "./indicators";
import type { Candle, ChartTimeframe, DataStamp } from "./types";
import { TIMEFRAME_SECONDS } from "./types";

export const STRUCTURE_TIMEFRAMES: ChartTimeframe[] = ["15m", "1h", "4h", "1d"];

export type StructureBias = "bullish" | "bearish" | "neutral";

export type SwingPoint = {
  index: number;
  time: number;
  price: number;
  kind: "high" | "low";
};

export type StructureBreak = {
  kind: "BOS" | "CHoCH";
  direction: "bullish" | "bearish";
  price: number;
  time: number;
  swingPrice: number;
  swingTime: number;
};

export type OrderBlock = {
  direction: "bullish" | "bearish";
  high: number;
  low: number;
  time: number;
  bosTime: number;
};

export type FairValueGap = {
  direction: "bullish" | "bearish";
  high: number;
  low: number;
  time: number;
  filled: boolean;
  mitigated: boolean;
};

export type LiquiditySweep = {
  side: "buy_side" | "sell_side";
  swingPrice: number;
  wickPrice: number;
  close: number;
  time: number;
};

export type MarketStructureSnapshot = {
  symbol: string;
  timeframe: ChartTimeframe;
  bias: StructureBias;
  lastClose: number;
  lastCandleTime: number;
  swings: SwingPoint[];
  breaks: StructureBreak[];
  orderBlocks: OrderBlock[];
  fairValueGaps: FairValueGap[];
  support: number[];
  resistance: number[];
  liquiditySweeps: LiquiditySweep[];
  lastUpdated: string;
  stamp: DataStamp;
};

const SWING_LOOKBACK = 2;

export function closedStructureCandles(
  candles: Candle[],
  timeframe: ChartTimeframe,
  nowSec = Date.now() / 1000,
): Candle[] {
  if (!candles.length) return [];
  const last = candles[candles.length - 1];
  const closesAt = last.time + TIMEFRAME_SECONDS[timeframe];
  if (nowSec < closesAt) return candles.slice(0, -1);
  return candles;
}

export function findSwings(candles: Candle[], lookback = SWING_LOOKBACK): SwingPoint[] {
  const swings: SwingPoint[] = [];
  if (candles.length < lookback * 2 + 1) return swings;
  for (let i = lookback; i < candles.length - lookback; i++) {
    const candle = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - lookback; j <= i + lookback; j++) {
      if (j === i) continue;
      if (candles[j].high >= candle.high) isHigh = false;
      if (candles[j].low <= candle.low) isLow = false;
    }
    if (isHigh) swings.push({ index: i, time: candle.time, price: candle.high, kind: "high" });
    if (isLow) swings.push({ index: i, time: candle.time, price: candle.low, kind: "low" });
  }
  return swings;
}

function lastSwingBefore(swings: SwingPoint[], kind: "high" | "low", index: number) {
  for (let i = swings.length - 1; i >= 0; i--) {
    if (swings[i].kind === kind && swings[i].index < index) return swings[i];
  }
  return null;
}

function lastOppositeCandle(candles: Candle[], fromIndex: number, direction: "bullish" | "bearish") {
  for (let i = fromIndex; i >= 0; i--) {
    const candle = candles[i];
    const bearish = candle.close < candle.open;
    const bullish = candle.close > candle.open;
    if (direction === "bullish" && bearish) return { candle, index: i };
    if (direction === "bearish" && bullish) return { candle, index: i };
  }
  return null;
}

export function detectStructureBreaks(candles: Candle[], swings: SwingPoint[]): StructureBreak[] {
  const breaks: StructureBreak[] = [];
  let bias: StructureBias = "neutral";
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];
    const swingHigh = lastSwingBefore(swings, "high", i);
    const swingLow = lastSwingBefore(swings, "low", i);
    if (swingHigh && candle.close > swingHigh.price) {
      const kind: StructureBreak["kind"] = bias === "bearish" ? "CHoCH" : "BOS";
      const already = breaks.some(
        (item) => item.direction === "bullish" && item.swingTime === swingHigh.time && item.kind === kind,
      );
      if (!already) {
        breaks.push({
          kind,
          direction: "bullish",
          price: candle.close,
          time: candle.time,
          swingPrice: swingHigh.price,
          swingTime: swingHigh.time,
        });
        bias = "bullish";
      }
    }
    if (swingLow && candle.close < swingLow.price) {
      const kind: StructureBreak["kind"] = bias === "bullish" ? "CHoCH" : "BOS";
      const already = breaks.some(
        (item) => item.direction === "bearish" && item.swingTime === swingLow.time && item.kind === kind,
      );
      if (!already) {
        breaks.push({
          kind,
          direction: "bearish",
          price: candle.close,
          time: candle.time,
          swingPrice: swingLow.price,
          swingTime: swingLow.time,
        });
        bias = "bearish";
      }
    }
  }
  return breaks;
}

function uniqueByKey<T>(items: T[], keyOf: (item: T) => string) {
  const seen = new Set<string>();
  const unique: T[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(item);
  }
  return unique;
}

export function detectOrderBlocks(candles: Candle[], breaks: StructureBreak[]): OrderBlock[] {
  const blocks: OrderBlock[] = [];
  for (const brk of breaks) {
    const bosIndex = candles.findIndex((candle) => candle.time === brk.time);
    if (bosIndex <= 0) continue;
    const opposite = lastOppositeCandle(candles, bosIndex - 1, brk.direction);
    if (!opposite) continue;
    blocks.push({
      direction: brk.direction,
      high: opposite.candle.high,
      low: opposite.candle.low,
      time: opposite.candle.time,
      bosTime: brk.time,
    });
  }
  return uniqueByKey(blocks, (block) => `${block.time}-${block.direction}-${block.high}-${block.low}`).slice(-8);
}

export function detectFairValueGaps(candles: Candle[]): FairValueGap[] {
  const gaps: FairValueGap[] = [];
  for (let i = 2; i < candles.length; i++) {
    const left = candles[i - 2];
    const right = candles[i];
    if (left.high < right.low) {
      const low = left.high;
      const high = right.low;
      const later = candles.slice(i + 1);
      const filled = later.some((candle) => candle.low <= low);
      const mitigated = later.some((candle) => candle.low < high && candle.high > low);
      gaps.push({
        direction: "bullish",
        high,
        low,
        time: candles[i - 1].time,
        filled,
        mitigated: mitigated && !filled,
      });
    }
    if (left.low > right.high) {
      const high = left.low;
      const low = right.high;
      const later = candles.slice(i + 1);
      const filled = later.some((candle) => candle.high >= high);
      const mitigated = later.some((candle) => candle.high > low && candle.low < high);
      gaps.push({
        direction: "bearish",
        high,
        low,
        time: candles[i - 1].time,
        filled,
        mitigated: mitigated && !filled,
      });
    }
  }
  return uniqueByKey(gaps, (gap) => `${gap.time}-${gap.direction}-${gap.low}-${gap.high}`).slice(-10);
}

export function detectLiquiditySweeps(candles: Candle[], swings: SwingPoint[]): LiquiditySweep[] {
  const sweeps: LiquiditySweep[] = [];
  for (let i = 0; i < candles.length; i++) {
    const candle = candles[i];
    const swingHigh = lastSwingBefore(swings, "high", i);
    const swingLow = lastSwingBefore(swings, "low", i);
    if (swingHigh && candle.high > swingHigh.price && candle.close < swingHigh.price) {
      sweeps.push({
        side: "buy_side",
        swingPrice: swingHigh.price,
        wickPrice: candle.high,
        close: candle.close,
        time: candle.time,
      });
    }
    if (swingLow && candle.low < swingLow.price && candle.close > swingLow.price) {
      sweeps.push({
        side: "sell_side",
        swingPrice: swingLow.price,
        wickPrice: candle.low,
        close: candle.close,
        time: candle.time,
      });
    }
  }
  return uniqueByKey(sweeps, (sweep) => `${sweep.time}-${sweep.side}-${sweep.swingPrice}`).slice(-8);
}

export function keyLevels(candles: Candle[], swings: SwingPoint[]) {
  const sr = supportResistance(candles);
  const support = [
    ...swings.filter((swing) => swing.kind === "low").slice(-4).map((swing) => swing.price),
    sr.support,
  ].filter((value) => Number.isFinite(value));
  const resistance = [
    ...swings.filter((swing) => swing.kind === "high").slice(-4).map((swing) => swing.price),
    sr.resistance,
  ].filter((value) => Number.isFinite(value));
  return {
    support: [...new Set(support.map((value) => Number(value.toFixed(8))))].sort((a, b) => b - a),
    resistance: [...new Set(resistance.map((value) => Number(value.toFixed(8))))].sort((a, b) => a - b),
  };
}

export function analyzeMarketStructure(input: {
  symbol: string;
  timeframe: ChartTimeframe;
  candles: Candle[];
  fetchedAt: string;
  source: string;
  nowSec?: number;
}): MarketStructureSnapshot {
  const closed = closedStructureCandles(input.candles, input.timeframe, input.nowSec);
  if (closed.length < 20) {
    throw new Error(`Not enough closed MEXC candles to read ${input.symbol} ${input.timeframe} structure`);
  }
  const swings = findSwings(closed);
  const breaks = detectStructureBreaks(closed, swings);
  const lastBreak = breaks.at(-1);
  const levels = keyLevels(closed, swings);
  const last = closed[closed.length - 1];
  return {
    symbol: input.symbol,
    timeframe: input.timeframe,
    bias: lastBreak?.direction ?? "neutral",
    lastClose: last.close,
    lastCandleTime: last.time,
    swings: swings.slice(-12),
    breaks: breaks.slice(-8),
    orderBlocks: detectOrderBlocks(closed, breaks),
    fairValueGaps: detectFairValueGaps(closed),
    support: levels.support,
    resistance: levels.resistance,
    liquiditySweeps: detectLiquiditySweeps(closed, swings),
    lastUpdated: input.fetchedAt,
    stamp: {
      kind: "inferred",
      source: input.source,
      fetchedAt: input.fetchedAt,
    },
  };
}
