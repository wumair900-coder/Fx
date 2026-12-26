import { DEFAULT_FEE_PCT, DEFAULT_MAX_HOLD_MINUTES, SCALP_TIME_CLOSE_REASON } from "../config/trading";
import { netLeveragedPnlPct, rawMovePct } from "./leverage";
import type { Candle, Direction, SignalStatus, Timeframe } from "./types";

export const OPEN_STATUSES: SignalStatus[] = ["ACTIVE", "OPEN", "TP1_HIT", "TP2_HIT"];

export type HitSnapshot = {
  status: SignalStatus;
  currentPrice: number;
  hitPrice: number | null;
  closePrice: number | null;
  closedAt: string | null;
  pnlPercent: number;
  leveragedPnlPct: number;
  tp1HitAt: string | null;
  tp2HitAt: string | null;
  tp3HitAt: string | null;
  slHitAt: string | null;
  closeReason: string | null;
  events: Array<{
    eventType: "TP1_HIT" | "TP2_HIT" | "TP3_HIT" | "SL_HIT" | "TIME_CLOSE";
    status: SignalStatus;
    hitPrice: number;
    pnlPercent: number;
    leveragedPnlPct: number;
    at: string;
  }>;
};

export function canonicalStatus(status: string | null | undefined): SignalStatus {
  const value = (status || "ACTIVE").trim();
  if (value === "Active" || value === "ACTIVE" || value === "OPEN" || value === "Open") return "ACTIVE";
  if (value === "TP1 Hit" || value === "TP1_HIT") return "TP1_HIT";
  if (value === "TP2 Hit" || value === "TP2_HIT") return "TP2_HIT";
  if (value === "TP3 Hit" || value === "TP3_HIT" || value === "TP_HIT" || value === "TP Hit") return "TP3_HIT";
  if (value === "SL Hit" || value === "SL_HIT") return "SL_HIT";
  if (value === "Closed" || value === "CLOSED") return "CLOSED";
  if (value === "TIME_CLOSE" || value === "CLOSED_15M" || value === "15m Time Close") return "TIME_CLOSE";
  return "ACTIVE";
}

export function statusLabel(status: string | null | undefined) {
  const canonical = canonicalStatus(status);
  if (canonical === "ACTIVE") return "Open";
  if (canonical === "TP1_HIT") return "TP1 Hit";
  if (canonical === "TP2_HIT") return "TP2 Hit";
  if (canonical === "TP3_HIT" || canonical === "TP_HIT") return "TP Hit";
  if (canonical === "SL_HIT") return "SL Hit";
  if (canonical === "TIME_CLOSE") return "15m Time Close";
  return "Closed";
}

export function isOpenStatus(status: string | null | undefined) {
  return OPEN_STATUSES.includes(canonicalStatus(status));
}

export function isTpStatus(status: string | null | undefined) {
  const canonical = canonicalStatus(status);
  return canonical === "TP1_HIT" || canonical === "TP2_HIT" || canonical === "TP3_HIT" || canonical === "TP_HIT";
}

export function pnlPercent(direction: Direction, entry: number, price: number) {
  return Number(rawMovePct(direction, entry, price).toFixed(4));
}

function isoFromUnix(seconds: number) {
  return new Date(seconds * 1000).toISOString();
}

export function evaluateHits(input: {
  direction: Direction;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  tp3: number;
  createdAt: string;
  timeframe?: Timeframe;
  leverage?: number;
  feePct?: number;
  lastCheckedAt?: string | null;
  status?: string | null;
  tp1HitAt?: string | null;
  tp2HitAt?: string | null;
  tp3HitAt?: string | null;
  slHitAt?: string | null;
  candles: Array<Pick<Candle, "time" | "high" | "low" | "close">>;
  lastPrice: number;
  markPrice?: number | null;
  scalpingModeEnabled?: boolean;
  maxHoldMinutes?: number;
  nowSec?: number;
}): HitSnapshot {
  const direction = input.direction;
  const long = direction === "LONG";
  const leverage = input.leverage;
  const feePct = input.feePct ?? DEFAULT_FEE_PCT;
  let status = canonicalStatus(input.status);
  let tp1HitAt = input.tp1HitAt ?? null;
  let tp2HitAt = input.tp2HitAt ?? null;
  let tp3HitAt = input.tp3HitAt ?? null;
  let slHitAt = input.slHitAt ?? null;
  let hitPrice: number | null = null;
  let closedAt: string | null = null;
  const events: HitSnapshot["events"] = [];
  const created = Math.floor(new Date(input.createdAt).getTime() / 1000);
  const candleSeconds = 60;
  const since = Math.floor(new Date(input.lastCheckedAt || input.createdAt).getTime() / 1000);
  const livePrices = [input.lastPrice, input.markPrice].filter((n): n is number => Number.isFinite(n) && (n as number) > 0);
  const currentPrice = livePrices[0] ?? input.entry;

  const record = (eventType: HitSnapshot["events"][number]["eventType"], price: number, at: string) => {
    if (eventType === "TP1_HIT" && tp1HitAt) return;
    if (eventType === "TP2_HIT" && tp2HitAt) return;
    if (eventType === "TP3_HIT" && tp3HitAt) return;
    if (eventType === "SL_HIT" && slHitAt) return;
    if (eventType === "TP1_HIT") tp1HitAt = at;
    if (eventType === "TP2_HIT") {
      tp1HitAt ??= at;
      tp2HitAt = at;
    }
    if (eventType === "TP3_HIT") {
      tp1HitAt ??= at;
      tp2HitAt ??= at;
      tp3HitAt = at;
    }
    if (eventType === "SL_HIT") slHitAt = at;
    status = eventType;
    hitPrice = price;
    if (eventType === "SL_HIT" || eventType === "TP3_HIT") closedAt = at;
    events.push({
      eventType,
      status: eventType,
      hitPrice: price,
      pnlPercent: pnlPercent(direction, input.entry, price),
      leveragedPnlPct: netLeveragedPnlPct(direction, input.entry, price, leverage, feePct),
      at,
    });
  };

  const consider = (high: number, low: number, at: string) => {
    if (status === "TP3_HIT" || status === "SL_HIT" || status === "CLOSED" || status === "TIME_CLOSE") return;
    const slHit = long ? low <= input.sl : high >= input.sl;
    const tp1Hit = long ? high >= input.tp1 : low <= input.tp1;
    const tp2Hit = long ? high >= input.tp2 : low <= input.tp2;
    const tp3Hit = long ? high >= input.tp3 : low <= input.tp3;
    if (slHit && (tp1Hit || tp2Hit || tp3Hit || !tp3HitAt)) {
      record("SL_HIT", input.sl, at);
      return;
    }
    if (tp1Hit) record("TP1_HIT", input.tp1, at);
    if (tp2Hit) record("TP2_HIT", input.tp2, at);
    if (tp3Hit) record("TP3_HIT", input.tp3, at);
  };

  const scalping = Boolean(input.scalpingModeEnabled);
  const holdMinutes = input.maxHoldMinutes ?? DEFAULT_MAX_HOLD_MINUTES;
  const deadline = created + holdMinutes * 60;
  const nowSec = input.nowSec ?? Math.floor(Date.now() / 1000);
  const relevant = input.candles
    .filter((candle) => candle.time + candleSeconds > Math.min(created, since) && candle.time + candleSeconds > created)
    .filter((candle) => !scalping || candle.time + candleSeconds <= deadline)
    .sort((a, b) => a.time - b.time);
  for (const candle of relevant) {
    consider(candle.high, candle.low, isoFromUnix(Math.max(candle.time, created)));
    if (status === "TP3_HIT" || status === "SL_HIT") break;
  }

  const deadlinePassed = scalping && nowSec >= deadline;
  if (status !== "TP3_HIT" && status !== "SL_HIT" && status !== "CLOSED" && status !== "TIME_CLOSE" && livePrices.length && !deadlinePassed) {
    const high = Math.max(...livePrices);
    const low = Math.min(...livePrices);
    consider(high, low, new Date().toISOString());
  }

  let closeReason: string | null = null;
  if (deadlinePassed && status !== "TP3_HIT" && status !== "SL_HIT" && status !== "CLOSED" && status !== "TIME_CLOSE") {
    const deadlineCandle = [...input.candles]
      .filter((candle) => candle.time + candleSeconds <= deadline && candle.time + candleSeconds > created)
      .sort((a, b) => a.time - b.time)
      .at(-1);
    if (deadlineCandle && Number.isFinite(deadlineCandle.close) && deadlineCandle.close > 0) {
      const at = isoFromUnix(deadline);
      status = "TIME_CLOSE";
      hitPrice = deadlineCandle.close;
      closedAt = at;
      closeReason = SCALP_TIME_CLOSE_REASON;
      events.push({
        eventType: "TIME_CLOSE",
        status: "TIME_CLOSE",
        hitPrice: deadlineCandle.close,
        pnlPercent: pnlPercent(direction, input.entry, deadlineCandle.close),
        leveragedPnlPct: netLeveragedPnlPct(direction, input.entry, deadlineCandle.close, leverage, feePct),
        at,
      });
    }
  }

  const closed = status === "TP3_HIT" || status === "SL_HIT" || status === "TIME_CLOSE";
  const mark = hitPrice ?? currentPrice;
  const priceForPnl = closed ? mark : currentPrice;
  return {
    status,
    currentPrice: closed ? mark : currentPrice,
    hitPrice,
    closePrice: closed ? mark : null,
    closedAt: closed ? closedAt ?? new Date().toISOString() : null,
    pnlPercent: pnlPercent(direction, input.entry, priceForPnl),
    leveragedPnlPct: netLeveragedPnlPct(direction, input.entry, priceForPnl, leverage, feePct),
    tp1HitAt,
    tp2HitAt,
    tp3HitAt,
    slHitAt,
    closeReason,
    events,
  };
}
