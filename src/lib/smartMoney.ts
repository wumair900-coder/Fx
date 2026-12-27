import type { DealPrint, OrderBookSnapshot, WhaleFlow } from "./mexc";
import { summarizeWhaleFlow } from "./mexc";
import type { Candle, DataStamp, WhaleAlert, WhaleSnapshot } from "./types";

export function bookImbalance(book: OrderBookSnapshot) {
  const bidVol = book.bids.slice(0, 15).reduce((sum, level) => sum + level.volume, 0);
  const askVol = book.asks.slice(0, 15).reduce((sum, level) => sum + level.volume, 0);
  const total = bidVol + askVol;
  const imbalance = total > 0 ? (bidVol - askVol) / total : 0;
  return { bidVol, askVol, imbalance };
}

export function detectStopHunt(candles: Candle[]) {
  if (candles.length < 8) return null;
  const last = candles[candles.length - 1];
  const prior = candles.slice(-8, -1);
  const swingHigh = Math.max(...prior.map((c) => c.high));
  const swingLow = Math.min(...prior.map((c) => c.low));
  const sweptHigh = last.high > swingHigh && last.close < swingHigh;
  const sweptLow = last.low < swingLow && last.close > swingLow;
  if (sweptHigh) {
    return { side: "sell" as const, detail: `Wick above prior swing high ${swingHigh} then close back below it` };
  }
  if (sweptLow) {
    return { side: "buy" as const, detail: `Wick below prior swing low ${swingLow} then close back above it` };
  }
  return null;
}

export function detectLiquidityShift(candles: Candle[], flow: WhaleFlow) {
  if (candles.length < 12) return null;
  const recent = candles.slice(-6);
  const earlier = candles.slice(-12, -6);
  const recentVol = recent.reduce((sum, c) => sum + c.volume, 0);
  const earlierVol = earlier.reduce((sum, c) => sum + c.volume, 0) || 1;
  const priceChange = recent[recent.length - 1].close - earlier[0].close;
  if (recentVol > earlierVol * 1.35 && priceChange >= 0 && flow.netNotional > 0) {
    return { kind: "accumulation" as const, detail: "Rising volume with net aggressive buying on MEXC deals" };
  }
  if (recentVol > earlierVol * 1.35 && priceChange <= 0 && flow.netNotional < 0) {
    return { kind: "distribution" as const, detail: "Rising volume with net aggressive selling on MEXC deals" };
  }
  return null;
}

function alert(
  partial: Omit<WhaleAlert, "id" | "stamp"> & { stamp: DataStamp },
): WhaleAlert {
  return {
    ...partial,
    id: `${partial.symbol}-${partial.kind}-${partial.stamp.fetchedAt}`,
  };
}

export function buildWhaleAlerts(input: {
  symbol: string;
  deals: DealPrint[];
  book: OrderBookSnapshot | null;
  candles: Candle[];
  amount24: number;
  previousAmount24?: number | null;
  exchangeStamp: DataStamp;
  inferredStamp: DataStamp;
}): WhaleAlert[] {
  const alerts: WhaleAlert[] = [];
  const flow = summarizeWhaleFlow(input.deals);
  const sorted = [...input.deals].sort((a, b) => b.notional - a.notional);
  const largest = sorted[0];
  const median = sorted[Math.floor(sorted.length / 2)]?.notional ?? 0;
  if (largest && median > 0 && largest.notional >= median * 8) {
    alerts.push(
      alert({
        symbol: input.symbol,
        kind: "large_deal",
        side: largest.side,
        title: `Large ${largest.side} deal on ${input.symbol}`,
        detail: `MEXC print ${largest.volume} contracts @ ${largest.price} · USDT notional ${largest.notional.toFixed(2)} after contract size`,
        notional: largest.notional,
        stamp: input.exchangeStamp,
      }),
    );
  }
  if (flow.largeDealRatio >= 0.12) {
    alerts.push(
      alert({
        symbol: input.symbol,
        kind: "aggressive_flow",
        side: flow.netNotional >= 0 ? "buy" : "sell",
        title: `Aggressive ${flow.netNotional >= 0 ? "buy" : "sell"} flow on ${input.symbol}`,
        detail: `Taker buy ${flow.buyNotional.toFixed(0)} vs sell ${flow.sellNotional.toFixed(0)} from recent MEXC deals`,
        notional: Math.abs(flow.netNotional),
        stamp: input.exchangeStamp,
      }),
    );
  }
  if (input.previousAmount24 && input.previousAmount24 > 0) {
    const change = ((input.amount24 - input.previousAmount24) / input.previousAmount24) * 100;
    if (change >= 8) {
      alerts.push(
        alert({
          symbol: input.symbol,
          kind: "unusual_volume",
          side: "neutral",
          title: `Unusual volume on ${input.symbol}`,
          detail: `24h turnover rose ${change.toFixed(1)}% versus the previous MEXC ticker snapshot`,
          stamp: input.exchangeStamp,
        }),
      );
    }
  }
  if (input.book) {
    const { imbalance } = bookImbalance(input.book);
    if (Math.abs(imbalance) >= 0.28) {
      alerts.push(
        alert({
          symbol: input.symbol,
          kind: "book_imbalance",
          side: imbalance > 0 ? "buy" : "sell",
          title: `Order-book imbalance on ${input.symbol}`,
          detail: `Top-of-book ${imbalance > 0 ? "bid" : "ask"} imbalance ${(Math.abs(imbalance) * 100).toFixed(1)}% from MEXC depth`,
          stamp: input.exchangeStamp,
        }),
      );
    }
  }
  const shift = detectLiquidityShift(input.candles, flow);
  if (shift) {
    alerts.push(
      alert({
        symbol: input.symbol,
        kind: shift.kind,
        side: shift.kind === "accumulation" ? "buy" : "sell",
        title: `${shift.kind === "accumulation" ? "Liquidity accumulation" : "Liquidity distribution"} on ${input.symbol}`,
        detail: shift.detail,
        stamp: input.inferredStamp,
      }),
    );
  }
  const hunt = detectStopHunt(input.candles);
  if (hunt) {
    alerts.push(
      alert({
        symbol: input.symbol,
        kind: hunt.side === "sell" ? "stop_hunt" : "liquidity_sweep",
        side: hunt.side,
        title: `${hunt.side === "sell" ? "Potential stop hunt" : "Potential liquidity sweep"} on ${input.symbol}`,
        detail: hunt.detail,
        stamp: input.inferredStamp,
      }),
    );
  }
  return alerts;
}

export function emptyWhaleSnapshot(stamp: DataStamp): WhaleSnapshot {
  return { alerts: [], lastUpdated: stamp.fetchedAt, stamp };
}
