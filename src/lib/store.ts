import { sql } from "./db";
import { canonicalStatus, evaluateHits, isOpenStatus, pnlPercent } from "./hits";
import { getKlines, getTickers } from "./mexc";
import type { HistorySummary, Signal, SignalEvent, SignalStatus, Timeframe } from "./types";

type SignalRow = {
  id: string;
  symbol: string;
  display_name: string | null;
  direction: "LONG" | "SHORT";
  side: string | null;
  timeframe: Timeframe;
  entry: number;
  entry_price: number | null;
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
  status: string;
  last_price: number | null;
  current_price: number | null;
  hit_price: number | null;
  pnl_percent: number | null;
  source: string | null;
  origin: string;
  day_key: string;
  price_scale: number | null;
  grade: Signal["grade"] | null;
  confluence: number | null;
  tp1_hit_at: string | Date | null;
  tp2_hit_at: string | Date | null;
  tp3_hit_at: string | Date | null;
  sl_hit_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  closed_at: string | Date | null;
};

export type HistorySignal = Signal & {
  status: SignalStatus;
  createdAt: string;
  origin: string;
};

function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function iso(value: string | Date | null | undefined) {
  if (!value) return null;
  return new Date(value).toISOString();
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

function rowToSignal(row: SignalRow): HistorySignal {
  const status = canonicalStatus(row.status);
  const entry = Number(row.entry_price ?? row.entry);
  const current = Number(row.current_price ?? row.last_price ?? entry);
  return {
    id: row.id,
    symbol: row.symbol,
    displayName: row.display_name || row.symbol,
    direction: row.direction,
    timeframe: row.timeframe,
    entry,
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
    lastPrice: current,
    currentPrice: current,
    fundingRate: 0,
    change24h: 0,
    priceScale: Number(row.price_scale ?? 4),
    timestamp: new Date(row.created_at).toISOString(),
    source: (row.source as Signal["source"]) || "cached",
    status,
    grade: row.grade ?? undefined,
    confluence: row.confluence ?? Number(row.confidence),
    hitPrice: row.hit_price == null ? null : Number(row.hit_price),
    pnlPercent: row.pnl_percent == null ? pnlPercent(row.direction, entry, current) : Number(row.pnl_percent),
    tp1HitAt: iso(row.tp1_hit_at),
    tp2HitAt: iso(row.tp2_hit_at),
    tp3HitAt: iso(row.tp3_hit_at),
    slHitAt: iso(row.sl_hit_at),
    createdAt: new Date(row.created_at).toISOString(),
    origin: row.origin,
  };
}

async function writeHistorySnapshot(signal: HistorySignal) {
  await sql(
    `insert into signal_history (
      id, symbol, side, timeframe, entry_price, entry_low, entry_high, sl, tp1, tp2, tp3,
      leverage_min, leverage_max, confidence, rr, status, tp1_hit_at, tp2_hit_at, tp3_hit_at, sl_hit_at,
      hit_price, pnl_percent, current_price, grade, confluence, payload, created_at, updated_at
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27, now()
    )
    on conflict (id) do update set
      status = excluded.status,
      tp1_hit_at = excluded.tp1_hit_at,
      tp2_hit_at = excluded.tp2_hit_at,
      tp3_hit_at = excluded.tp3_hit_at,
      sl_hit_at = excluded.sl_hit_at,
      hit_price = excluded.hit_price,
      pnl_percent = excluded.pnl_percent,
      current_price = excluded.current_price,
      grade = excluded.grade,
      confluence = excluded.confluence,
      payload = excluded.payload,
      updated_at = now()`,
    [
      signal.id,
      signal.symbol,
      signal.direction,
      signal.timeframe,
      signal.entry,
      signal.entryLow,
      signal.entryHigh,
      signal.sl,
      signal.tp1,
      signal.tp2,
      signal.tp3,
      signal.leverageMin,
      signal.leverageMax,
      signal.confidence,
      signal.rr,
      signal.status,
      signal.tp1HitAt,
      signal.tp2HitAt,
      signal.tp3HitAt,
      signal.slHitAt,
      signal.hitPrice,
      signal.pnlPercent,
      signal.currentPrice ?? signal.lastPrice,
      signal.grade ?? null,
      signal.confluence ?? signal.confidence,
      JSON.stringify(signal),
      signal.createdAt,
    ],
  );
}

async function logEvent(
  signalId: string,
  eventType: string,
  status: SignalStatus,
  hitPrice: number | null,
  pnl: number | null,
  details: Record<string, unknown>,
  at?: string,
) {
  await sql(
    `insert into signal_events (id, signal_id, event_type, status, hit_price, pnl_percent, details, created_at)
     values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
     on conflict (id) do nothing`,
    [
      `${signalId}:${eventType}:${at ?? "created"}`,
      signalId,
      eventType,
      status,
      hitPrice,
      pnl,
      JSON.stringify(details),
      at ?? new Date().toISOString(),
    ],
  );
}

export async function persistSignals(signals: Signal[], origin: "daily" | "manual") {
  const key = dayKey();
  for (const signal of signals) {
    const existing = await sql<{ id: string }>(`select id from signals where id = $1 limit 1`, [signal.id]);
    if (existing.length) continue;
    await sql(
      `insert into signals (
        id, symbol, display_name, direction, side, timeframe, entry, entry_price, entry_low, entry_high,
        tp1, tp2, tp3, sl, tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence,
        leverage_min, leverage_max, reasons, indicators, status, last_price, current_price, source, origin, day_key,
        price_scale, grade, confluence, pnl_percent
      ) values (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23::jsonb,$24::jsonb,
        'ACTIVE',$25,$26,$27,$28,$29,$30,$31,$32,0
      )`,
      [
        signal.id,
        signal.symbol,
        signal.displayName,
        signal.direction,
        signal.direction,
        signal.timeframe,
        signal.entry,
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
        signal.currentPrice ?? signal.lastPrice,
        signal.source,
        origin,
        key,
        signal.priceScale,
        signal.grade ?? null,
        signal.confluence ?? signal.confidence,
      ],
    );
    const saved: HistorySignal = {
      ...signal,
      status: "ACTIVE",
      createdAt: signal.timestamp,
      origin,
      currentPrice: signal.lastPrice,
      pnlPercent: 0,
    };
    await writeHistorySnapshot(saved);
    await logEvent(signal.id, "CREATED", "ACTIVE", signal.entry, 0, { symbol: signal.symbol, origin }, signal.timestamp);
  }
}

export async function checkHits() {
  const open = await sql<SignalRow>(
    `select * from signals
     where status in ('ACTIVE', 'TP1_HIT', 'TP2_HIT', 'Active', 'TP1 Hit', 'TP2 Hit')
     order by created_at desc
     limit 120`,
  );
  if (!open.length) return { checked: 0, updated: 0, events: 0 };

  const tickers = await getTickers();
  const priceMap = new Map(tickers.data.map((t) => [t.symbol, t]));
  const symbols = [...new Set(open.map((s) => s.symbol))];
  const klineMap = new Map<string, { time: number; high: number; low: number; close: number }[]>();
  for (const symbol of symbols) {
    try {
      const klines = await getKlines(symbol, "15m", 500);
      klineMap.set(symbol, klines.data);
    } catch {
      klineMap.set(symbol, []);
    }
  }

  let updated = 0;
  let events = 0;
  for (const row of open) {
    const ticker = priceMap.get(row.symbol);
    const lastPrice = ticker?.lastPrice ?? Number(row.current_price ?? row.last_price ?? row.entry);
    const markPrice = ticker?.fairPrice ?? ticker?.indexPrice ?? null;
    const result = evaluateHits({
      direction: row.direction,
      entry: Number(row.entry_price ?? row.entry),
      sl: Number(row.sl),
      tp1: Number(row.tp1),
      tp2: Number(row.tp2),
      tp3: Number(row.tp3),
      createdAt: new Date(row.created_at).toISOString(),
      status: row.status,
      tp1HitAt: iso(row.tp1_hit_at),
      tp2HitAt: iso(row.tp2_hit_at),
      tp3HitAt: iso(row.tp3_hit_at),
      slHitAt: iso(row.sl_hit_at),
      candles: klineMap.get(row.symbol) ?? [],
      lastPrice,
      markPrice,
    });
    const closed = result.status === "SL_HIT" || result.status === "TP3_HIT";
    await sql(
      `update signals
       set status = $2, last_price = $3, current_price = $3, hit_price = coalesce($4, hit_price),
           pnl_percent = $5, tp1_hit_at = coalesce(tp1_hit_at, $6), tp2_hit_at = coalesce(tp2_hit_at, $7),
           tp3_hit_at = coalesce(tp3_hit_at, $8), sl_hit_at = coalesce(sl_hit_at, $9),
           updated_at = now(), closed_at = case when $10 then coalesce(closed_at, now()) else closed_at end
       where id = $1`,
      [
        row.id,
        result.status,
        result.currentPrice,
        result.hitPrice,
        result.pnlPercent,
        result.tp1HitAt,
        result.tp2HitAt,
        result.tp3HitAt,
        result.slHitAt,
        closed,
      ],
    );
    for (const event of result.events) {
      await logEvent(row.id, event.eventType, event.status, event.hitPrice, event.pnlPercent, { symbol: row.symbol }, event.at);
      events += 1;
    }
    const snapshot = rowToSignal({
      ...row,
      status: result.status,
      last_price: result.currentPrice,
      current_price: result.currentPrice,
      hit_price: result.hitPrice ?? row.hit_price,
      pnl_percent: result.pnlPercent,
      tp1_hit_at: result.tp1HitAt,
      tp2_hit_at: result.tp2HitAt,
      tp3_hit_at: result.tp3HitAt,
      sl_hit_at: result.slHitAt,
    });
    await writeHistorySnapshot(snapshot);
    if (result.status !== canonicalStatus(row.status) || result.events.length) updated += 1;
  }
  return { checked: open.length, updated, events };
}

function summarize(signals: HistorySignal[]): HistorySummary {
  const total = signals.length;
  const active = signals.filter((s) => isOpenStatus(s.status)).length;
  const closed = total - active;
  const tp1Hits = signals.filter((s) => s.tp1HitAt || s.status === "TP1_HIT" || s.status === "TP2_HIT" || s.status === "TP3_HIT").length;
  const tp2Hits = signals.filter((s) => s.tp2HitAt || s.status === "TP2_HIT" || s.status === "TP3_HIT").length;
  const tp3Hits = signals.filter((s) => s.tp3HitAt || s.status === "TP3_HIT").length;
  const slHits = signals.filter((s) => s.slHitAt || s.status === "SL_HIT").length;
  const tpHits = signals.filter((s) => s.status === "TP1_HIT" || s.status === "TP2_HIT" || s.status === "TP3_HIT").length;
  const decided = tp3Hits + slHits;
  const wins = tp3Hits;
  const cumulativePnl = signals.reduce((sum, s) => sum + (Number(s.pnlPercent) || 0), 0);
  return {
    total,
    active,
    closed,
    tpHits,
    tp1Hits,
    tp2Hits,
    tp3Hits,
    slHits,
    hitRate: decided ? tp3Hits / decided : 0,
    winRate: decided ? wins / decided : 0,
    cumulativePnl: Number(cumulativePnl.toFixed(4)),
  };
}

export async function listHistory() {
  try {
    await checkHits();
  } catch {
    // History should still return saved rows if live hit checks fail.
  }
  const rows = await sql<SignalRow>(`select * from signals order by created_at desc limit 400`);
  const signals = rows.map(rowToSignal);
  const events = await sql<{
    id: string;
    signal_id: string;
    event_type: string;
    status: string;
    hit_price: number | null;
    pnl_percent: number | null;
    created_at: string | Date;
  }>(`select * from signal_events order by created_at desc limit 800`).catch(() => []);
  return {
    signals,
    events: events.map(
      (event): SignalEvent => ({
        id: event.id,
        signalId: event.signal_id,
        eventType: event.event_type,
        status: canonicalStatus(event.status),
        hitPrice: event.hit_price == null ? null : Number(event.hit_price),
        pnlPercent: event.pnl_percent == null ? null : Number(event.pnl_percent),
        createdAt: new Date(event.created_at).toISOString(),
      }),
    ),
    summary: summarize(signals),
  };
}

export async function enrichDailySignals(signals: Signal[]) {
  if (!signals.length) return signals;
  try {
    await persistSignals(signals, "daily");
    await checkHits();
    const rows = await sql<SignalRow>(`select * from signals where day_key = $1 order by created_at desc`, [dayKey()]);
    const byId = new Map(rows.map((row) => [row.id, rowToSignal(row)]));
    return signals.map((signal) => {
      const saved = byId.get(signal.id);
      if (!saved) return signal;
      return {
        ...signal,
        status: saved.status,
        currentPrice: saved.currentPrice,
        lastPrice: saved.lastPrice,
        hitPrice: saved.hitPrice,
        pnlPercent: saved.pnlPercent,
        tp1HitAt: saved.tp1HitAt,
        tp2HitAt: saved.tp2HitAt,
        tp3HitAt: saved.tp3HitAt,
        slHitAt: saved.slHitAt,
      };
    });
  } catch {
    return signals;
  }
}
