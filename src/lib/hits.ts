import { tradingConfig } from "../config/trading";
import { leveragedPnlPct } from "./risk";
import type { Candle, Direction, SignalStatus } from "./types";

export const OPEN_STATUSES: SignalStatus[] = ["ACTIVE", "TP1_HIT", "TP2_HIT"];
export const CLOSED_STATUSES: SignalStatus[] = ["TP1_HIT", "TP2_HIT", "TP3_HIT", "SL_HIT", "CLOSED"];

export type HitSnapshot = {
  status: SignalStatus;
  currentPrice: number;
  hitPrice: number | null;
  exitPrice: number | null;
  pnlPercent: number;
  closed: boolean;
  closedAt: string | null;
  tp1HitAt: string | null;
  tp2HitAt: string | null;
  tp3HitAt: string | null;
  slHitAt: string | null;
  lastCheckedAt: string;
  events: Array<{
    eventType: "TP1_HIT" | "TP2_HIT" | "TP3_HIT" | "SL_HIT";
    status: SignalStatus;
    hitPrice: number;
    pnlPercent: number;
    at: string;
  }>;
};

export function canonicalStatus(status: string | null | undefined): SignalStatus {
  const value = (status || "ACTIVE").trim();
  if (value === "Active" || value === "ACTIVE") return "ACTIVE";
  if (value === "TP1 Hit" || value === "TP1_HIT") return "TP1_HIT";
  if (value === "TP2 Hit" || value === "TP2_HIT") return "TP2_HIT";
  if (value === "TP3 Hit" || value === "TP3_HIT") return "TP3_HIT";
  if (value === "SL Hit" || value === "SL_HIT") return "SL_HIT";
  if (value === "Closed" || value === "CLOSED") return "CLOSED";
  return "ACTIVE";
}

export function statusLabel(status: string | null | undefined) {
  const canonical = canonicalStatus(status);
  if (canonical === "ACTIVE") return "ACTIVE";
  if (canonical === "TP1_HIT") return "TP1 HIT";
  if (canonical === "TP2_HIT") return "TP2 HIT";
  if (canonical === "TP3_HIT") return "TP3 HIT";
  if (canonical === "SL_HIT") return "SL HIT";
  return "CLOSED";
}

export function isOpenStatus(status: string | null | undefined) {
  return OPEN_STATUSES.includes(canonicalStatus(status));
}

export function isClosedStatus(status: string | null | undefined) {
  const canonical = canonicalStatus(status);
  return canonical === "TP1_HIT" || canonical === "TP2_HIT" || canonical === "TP3_HIT" || canonical === "SL_HIT" || canonical === "CLOSED";
}

export function pnlPercent(direction: Direction, entry: number, price: number) {
  if (!entry) return 0;
  const raw = direction === "LONG" ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100;
  return Number(raw.toFixed(4));
}

function isoFromUnix(seconds: number) {
  return new Date(seconds * 1000).toISOString();
}

export function creationMinuteUnix(createdAt: string) {
  const created = Math.floor(new Date(createdAt).getTime() / 1000);
  return created - (created % 60);
}

export function evaluateHits(input: {
  direction: Direction;
  entry: number;
  sl: number;
  tp1: number;
  tp2: number;
  tp3: number;
  createdAt: string;
  status?: string | null;
  tp1HitAt?: string | null;
  tp2HitAt?: string | null;
  tp3HitAt?: string | null;
  slHitAt?: string | null;
  candles: Array<Pick<Candle, "time" | "high" | "low" | "close">>;
  lastPrice: number;
  markPrice?: number | null;
  leverage?: number;
  feePct?: number;
  closeOnAnyTp?: boolean;
}): HitSnapshot {
  const direction = input.direction;
  const long = direction === "LONG";
  const leverage = input.leverage ?? tradingConfig.defaultLeverage;
  const feePct = input.feePct ?? tradingConfig.defaultFeePct;
  const closeOnAnyTp = input.closeOnAnyTp ?? true;
  let status = canonicalStatus(input.status);
  let tp1HitAt = input.tp1HitAt ?? null;
  let tp2HitAt = input.tp2HitAt ?? null;
  let tp3HitAt = input.tp3HitAt ?? null;
  let slHitAt = input.slHitAt ?? null;
  let hitPrice: number | null = null;
  let closedAt: string | null = null;
  const events: HitSnapshot["events"] = [];
  const livePrices = [input.lastPrice, input.markPrice].filter((n): n is number => Number.isFinite(n) && (n as number) > 0);
  const currentPrice = livePrices[0] ?? input.entry;
  const checkedAt = new Date().toISOString();

  const record = (eventType: HitSnapshot["events"][number]["eventType"], price: number, at: string) => {
    if (eventType === "TP1_HIT" && tp1HitAt && closeOnAnyTp) return;
    if (eventType === "TP2_HIT" && tp2HitAt && closeOnAnyTp) return;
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
    closedAt = at;
    events.push({
      eventType,
      status: eventType,
      hitPrice: price,
      pnlPercent: leveragedPnlPct(direction, input.entry, price, leverage, feePct),
      at,
    });
  };

  const consider = (high: number, low: number, at: string) => {
    if (status === "TP3_HIT" || status === "SL_HIT" || status === "CLOSED") return;
    const slHit = long ? low <= input.sl : high >= input.sl;
    const tp1Hit = long ? high >= input.tp1 : low <= input.tp1;
    const tp2Hit = long ? high >= input.tp2 : low <= input.tp2;
    const tp3Hit = long ? high >= input.tp3 : low <= input.tp3;
    if (slHit) {
      record("SL_HIT", input.sl, at);
      return;
    }
    if (tp3Hit) {
      record("TP3_HIT", input.tp3, at);
      return;
    }
    if (tp2Hit) {
      record("TP2_HIT", input.tp2, at);
      return;
    }
    if (tp1Hit) {
      record("TP1_HIT", input.tp1, at);
    }
  };

  const startStatusOpen = isOpenStatus(canonicalStatus(input.status));
  if (startStatusOpen) {
    const start = creationMinuteUnix(input.createdAt);
    const relevant = input.candles.filter((c) => c.time >= start).sort((a, b) => a.time - b.time);
    for (const candle of relevant) {
      consider(candle.high, candle.low, isoFromUnix(candle.time));
      if (closeOnAnyTp && events.length) break;
      if (status === "TP3_HIT" || status === "SL_HIT") break;
    }

    if (isOpenStatus(status) && !(closeOnAnyTp && events.length) && livePrices.length) {
      const high = Math.max(...livePrices);
      const low = Math.min(...livePrices);
      consider(high, low, checkedAt);
    }
  }

  const closed = events.length > 0 || (!startStatusOpen && isClosedStatus(status));
  const mark = hitPrice ?? currentPrice;
  return {
    status,
    currentPrice,
    hitPrice,
    exitPrice: closed ? mark : null,
    pnlPercent: leveragedPnlPct(direction, input.entry, closed ? mark : currentPrice, leverage, feePct),
    closed,
    closedAt: closed ? closedAt ?? checkedAt : null,
    tp1HitAt,
    tp2HitAt,
    tp3HitAt,
    slHitAt,
    lastCheckedAt: checkedAt,
    events,
  };
}
