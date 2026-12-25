import { sql } from "./db";
import { getKlines, getTickers } from "./mexc";
import type { Signal, SignalStatus, Timeframe } from "./types";

type SignalRow = {
  id: string;
  symbol: string;
  display_name: string | null;
  direction: "LONG" | "SHORT";
  timeframe: Timeframe;
  entry: number;
  entry_low: number;
  entry_high: number;
  tp1: number;
  tp2: number;
  tp3: number;
  sl: number;
  tp1_pct: number;
  tp2_pct: number;
  tp3_pct: number;
  sl_pct: number;
  rr: number;
  confidence: number;
  leverage_min: number;
  leverage_max: number;
  reasons: string[] | string;
  indicators: Signal["indicators"] | string | null;
  status: SignalStatus;
  last_price: number | null;
  source: string | null;
  origin: string;
  day_key: string;
  price_scale: number | null;
  created_at: string | Date;
  updated_at: string | Date;
  closed_at: string | Date | null;
};

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function parseJson<T>(value: T | string | null, fallback: T): T {
  if (value == null) return fallback;
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value;
}

function rowToSignal(row: SignalRow): Signal & { status: SignalStatus; createdAt: string; origin: string } {
  return {
    id: row.id,
    symbol: row.symbol,
    displayName: row.display_name || row.symbol,
    direction: row.direction,
    timeframe: row.timeframe,
    entry: Number(row.entry),
    entryLow: Number(row.entry_low),
    entryHigh: Number(row.entry_high),
    tp1: Number(row.tp1),
    tp2: Number(row.tp2),
    tp3: Number(row.tp3),
    sl: Number(row.sl),
    tp1Pct: Number(row.tp1_pct),
    tp2Pct: Number(row.tp2_pct),
    tp3Pct: Number(row.tp3_pct),
    slPct: Number(row.sl_pct),
    rr: Number(row.rr),
    confidence: Number(row.confidence),
    leverageMin: Number(row.leverage_min),
    leverageMax: Number(row.leverage_max),
    reasons: parseJson(row.reasons, []),
    indicators: parseJson(row.indicators, {
      ema9: 0,
      ema21: 0,
      ema50: 0,
      rsi14: 0,
      macd: 0,
      macdSignal: 0,
      macdHist: 0,
      atr14: 0,
      volumeRatio: 0,
    }),
    lastPrice: Number(row.last_price ?? row.entry),
    fundingRate: 0,
    change24h: 0,
    priceScale: Number(row.price_scale ?? 4),
    timestamp: new Date(row.created_at).toISOString(),
    source: (row.source as Signal["source"]) || "cached",
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    origin: row.origin,
  };
}

export async function persistSignals(signals: Signal[], origin: "daily" | "manual") {
  const key = dayKey();
  for (const signal of signals) {
    const existing = await sql<{ id: string }>(
      `select id from signals
       where symbol = $1 and timeframe = $2 and direction = $3 and day_key = $4
         and status in ('Active', 'TP1 Hit', 'TP2 Hit')
       limit 1`,
      [signal.symbol, signal.timeframe, signal.direction, key],
    );
    if (existing.length) continue;
    await sql(
      `insert into signals (
        id, symbol, display_name, direction, timeframe, entry, entry_low, entry_high,
        tp1, tp2, tp3, sl, tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence,
        leverage_min, leverage_max, reasons, indicators, status, last_price, source, origin, day_key, price_scale
      ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22::jsonb,
        'Active',$23,$24,$25,$26,$27
      )`,
      [
        signal.id,
        signal.symbol,
        signal.displayName,
        signal.direction,
        signal.timeframe,
        signal.entry,
        signal.entryLow,
        signal.entryHigh,
        signal.tp1,
        signal.tp2,
        signal.tp3,
        signal.sl,
        signal.tp1Pct,
        signal.tp2Pct,
        signal.tp3Pct,
        signal.slPct,
        signal.rr,
        signal.confidence,
        signal.leverageMin,
        signal.leverageMax,
        JSON.stringify(signal.reasons),
        JSON.stringify(signal.indicators),
        signal.lastPrice,
        signal.source,
        origin,
        key,
        signal.priceScale,
      ],
    );
  }
}

function evaluateStatus(
  signal: SignalRow,
  candles: { time: number; high: number; low: number; close: number }[],
  lastPrice: number,
): { status: SignalStatus; lastPrice: number } {
  const created = Math.floor(new Date(signal.created_at).getTime() / 1000);
  const relevant = candles.filter((c) => c.time >= created - 60);
  let hitTp1 = false;
  let hitTp2 = false;
  let hitTp3 = false;
  const long = signal.direction === "LONG";

  for (const candle of relevant) {
    if (long) {
      if (candle.low <= signal.sl) return { status: "SL Hit", lastPrice };
      if (candle.high >= signal.tp3) hitTp3 = true;
      if (candle.high >= signal.tp2) hitTp2 = true;
      if (candle.high >= signal.tp1) hitTp1 = true;
    } else {
      if (candle.high >= signal.sl) return { status: "SL Hit", lastPrice };
      if (candle.low <= signal.tp3) hitTp3 = true;
      if (candle.low <= signal.tp2) hitTp2 = true;
      if (candle.low <= signal.tp1) hitTp1 = true;
    }
    if (hitTp3) return { status: "TP3 Hit", lastPrice };
  }

  if (long) {
    if (lastPrice <= signal.sl) return { status: "SL Hit", lastPrice };
    if (lastPrice >= signal.tp3) return { status: "TP3 Hit", lastPrice };
    if (lastPrice >= signal.tp2) hitTp2 = true;
    if (lastPrice >= signal.tp1) hitTp1 = true;
  } else {
    if (lastPrice >= signal.sl) return { status: "SL Hit", lastPrice };
    if (lastPrice <= signal.tp3) return { status: "TP3 Hit", lastPrice };
    if (lastPrice <= signal.tp2) hitTp2 = true;
    if (lastPrice <= signal.tp1) hitTp1 = true;
  }

  const ageMs = Date.now() - new Date(signal.created_at).getTime();
  if (ageMs > 7 * 24 * 3600_000) return { status: "Closed", lastPrice };
  if (hitTp2) return { status: "TP2 Hit", lastPrice };
  if (hitTp1) return { status: "TP1 Hit", lastPrice };
  return { status: "Active", lastPrice };
}

export async function refreshOpenSignals() {
  const open = await sql<SignalRow>(
    `select * from signals where status in ('Active', 'TP1 Hit', 'TP2 Hit') order by created_at desc limit 80`,
  );
  if (!open.length) return;
  const tickers = await getTickers();
  const priceMap = new Map(tickers.data.map((t) => [t.symbol, t.lastPrice]));
  const symbols = [...new Set(open.map((s) => s.symbol))];
  const klineMap = new Map<string, { time: number; high: number; low: number; close: number }[]>();
  for (const symbol of symbols) {
    try {
      const klines = await getKlines(symbol, "15m");
      klineMap.set(symbol, klines.data);
    } catch {
      klineMap.set(symbol, []);
    }
  }
  for (const row of open) {
    const lastPrice = priceMap.get(row.symbol) ?? Number(row.last_price ?? row.entry);
    const next = evaluateStatus(row, klineMap.get(row.symbol) ?? [], lastPrice);
    const closed = next.status === "SL Hit" || next.status === "TP3 Hit" || next.status === "Closed";
    await sql(
      `update signals
       set status = $2, last_price = $3, updated_at = now(), closed_at = case when $4 then now() else closed_at end
       where id = $1`,
      [row.id, next.status, next.lastPrice, closed],
    );
  }
}

export async function listHistory() {
  await refreshOpenSignals();
  const rows = await sql<SignalRow>(`select * from signals order by created_at desc limit 200`);
  const signals = rows.map(rowToSignal);
  const total = signals.length;
  const active = signals.filter((s) => s.status === "Active" || s.status === "TP1 Hit" || s.status === "TP2 Hit").length;
  const closed = total - active;
  const closedRows = signals.filter((s) => s.status === "SL Hit" || s.status === "TP3 Hit" || s.status === "Closed");
  const wins = closedRows.filter((s) => s.status === "TP3 Hit" || s.status === "TP2 Hit" || s.status === "TP1 Hit").length;
  const tpHits = signals.filter((s) => s.status === "TP1 Hit" || s.status === "TP2 Hit" || s.status === "TP3 Hit").length;
  const slHits = signals.filter((s) => s.status === "SL Hit").length;
  const decided = tpHits + slHits;
  return {
    signals,
    summary: {
      total,
      active,
      closed,
      tpHits,
      slHits,
      hitRate: decided ? tpHits / decided : 0,
      winRate: closedRows.length ? wins / closedRows.length : 0,
    },
  };
}
