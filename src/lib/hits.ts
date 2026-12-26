import type { Candle, Direction, SignalStatus } from "./types";

export const OPEN_STATUSES: SignalStatus[] = ["ACTIVE", "TP1_HIT", "TP2_HIT"];

export type HitSnapshot = {
  status: SignalStatus;
  currentPrice: number;
  hitPrice: number | null;
  pnlPercent: number;
  tp1HitAt: string | null;
  tp2HitAt: string | null;
  tp3HitAt: string | null;
  slHitAt: string | null;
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

export function pnlPercent(direction: Direction, entry: number, price: number) {
  if (!entry) return 0;
  const raw = direction === "LONG" ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100;
  return Number(raw.toFixed(4));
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
  status?: string | null;
  tp1HitAt?: string | null;
  tp2HitAt?: string | null;
  tp3HitAt?: string | null;
  slHitAt?: string | null;
  candles: Array<Pick<Candle, "time" | "high" | "low" | "close">>;
  lastPrice: number;
  markPrice?: number | null;
}): HitSnapshot {
  const direction = input.direction;
  const long = direction === "LONG";
  let status = canonicalStatus(input.status);
  let tp1HitAt = input.tp1HitAt ?? null;
  let tp2HitAt = input.tp2HitAt ?? null;
  let tp3HitAt = input.tp3HitAt ?? null;
  let slHitAt = input.slHitAt ?? null;
  let hitPrice: number | null = null;
  const events: HitSnapshot["events"] = [];
  const created = Math.floor(new Date(input.createdAt).getTime() / 1000);
  const livePrices = [input.lastPrice, input.markPrice].filter((n): n is number => Number.isFinite(n) && (n as number) > 0);
  const currentPrice = livePrices[0] ?? input.entry;

  const record = (
    eventType: HitSnapshot["events"][number]["eventType"],
    price: number,
    at: string,
  ) => {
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
    events.push({
      eventType,
      status: eventType,
      hitPrice: price,
      pnlPercent: pnlPercent(direction, input.entry, price),
      at,
    });
  };

  const consider = (high: number, low: number, at: string) => {
    if (status === "TP3_HIT" || status === "SL_HIT" || status === "CLOSED") return;
    const slHit = long ? low <= input.sl : high >= input.sl;
    const tp1Hit = long ? high >= input.tp1 : low <= input.tp1;
    const tp2Hit = long ? high >= input.tp2 : low <= input.tp2;
    const tp3Hit = long ? high >= input.tp3 : low <= input.tp3;
    if (slHit && !tp3HitAt) {
      record("SL_HIT", input.sl, at);
      return;
    }
    if (tp1Hit) record("TP1_HIT", input.tp1, at);
    if (tp2Hit) record("TP2_HIT", input.tp2, at);
    if (tp3Hit) record("TP3_HIT", input.tp3, at);
  };

  const relevant = input.candles
    .filter((c) => c.time >= created - 60)
    .sort((a, b) => a.time - b.time);
  for (const candle of relevant) {
    consider(candle.high, candle.low, isoFromUnix(candle.time));
    if (status === "TP3_HIT" || status === "SL_HIT") break;
  }

  if (status !== "TP3_HIT" && status !== "SL_HIT" && status !== "CLOSED" && livePrices.length) {
    const high = Math.max(...livePrices);
    const low = Math.min(...livePrices);
    consider(high, low, new Date().toISOString());
  }

  const mark = hitPrice ?? currentPrice;
  return {
    status,
    currentPrice,
    hitPrice,
    pnlPercent: pnlPercent(direction, input.entry, status === "ACTIVE" || status === "TP1_HIT" || status === "TP2_HIT" ? currentPrice : mark),
    tp1HitAt,
    tp2HitAt,
    tp3HitAt,
    slHitAt,
    events,
  };
}
