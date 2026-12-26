import { tradingConfig } from "../config/trading";
import { sql, withDbRetry } from "./db";
import { canonicalStatus, creationMinuteUnix, evaluateHits, isOpenStatus } from "./hits";
import { getMinuteKlines, getTickers } from "./mexc";
import { estimateLiquidationPrice, leveragedPnlPct, slBeyondLiquidation, tradeOutcome } from "./risk";
import type { HistorySummary, Signal, SignalEvent, SignalStatus, Timeframe } from "./types";
import { TIMEFRAME_SECONDS } from "./types";

type SignalRow = {
  id: string;
  symbol: string;
  display_name: string | null;
  direction: "LONG" | "SHORT";
  side: string | null;
  timeframe: Timeframe;
  candle_time: string | Date | null;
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
  leverage: number | null;
  leverage_min: number;
  leverage_max: number;
  reasons: string[] | string;
  indicators: Signal["indicators"] | string | null;
  status: string;
  last_price: number | null;
  current_price: number | null;
  hit_price: number | null;
  exit_price: number | null;
  pnl_percent: number | null;
  pnl_pct: number | null;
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
  hit_tp1_at: string | Date | null;
  hit_tp2_at: string | Date | null;
  hit_tp3_at: string | Date | null;
  hit_sl_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  closed_at: string | Date | null;
  last_checked_at: string | Date | null;
  liquidation_price: number | null;
  sl_beyond_liquidation: boolean | null;
  fee_pct: number | null;
};

export type MinuteCandle = { time: number; high: number; low: number; close: number };

export type HitCheckFeed = {
  getTickers: () => Promise<{ data: Array<{ symbol: string; lastPrice: number; fairPrice?: number; indexPrice?: number }> }>;
  getMinuteKlines: (symbol: string, startUnix: number) => Promise<MinuteCandle[]>;
};

export type HistorySignal = Signal & {
  status: SignalStatus;
  createdAt: string;
  origin: string;
};

const IMMUTABLE_LEVEL_FIELDS = ["entry", "tp1", "tp2", "tp3", "sl", "candle_time"] as const;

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

export function resolveCandleTime(signal: Pick<Signal, "candleTime" | "timestamp" | "timeframe">) {
  if (signal.candleTime && Number.isFinite(signal.candleTime) && signal.candleTime > 0) {
    const ms = signal.candleTime > 1e12 ? signal.candleTime : signal.candleTime * 1000;
    return new Date(ms);
  }
  const seconds = TIMEFRAME_SECONDS[signal.timeframe] || 3600;
  const ts = Math.floor(new Date(signal.timestamp).getTime() / 1000);
  const open = ts - (ts % seconds);
  return new Date(open * 1000);
}

function candleUnix(value: string | Date | null | undefined) {
  if (!value) return undefined;
  return Math.floor(new Date(value).getTime() / 1000);
}

function rowToSignal(row: SignalRow): HistorySignal {
  const status = canonicalStatus(row.status);
  const direction = (row.direction || row.side || "LONG") as Signal["direction"];
  const entry = Number(row.entry_price ?? row.entry);
  const current = Number(row.current_price ?? row.last_price ?? entry);
  const leverage = Number(row.leverage ?? tradingConfig.defaultLeverage);
  const feePct = Number(row.fee_pct ?? tradingConfig.defaultFeePct);
  const liquidationPrice =
    row.liquidation_price == null ? estimateLiquidationPrice(direction, entry, leverage) : Number(row.liquidation_price);
  const storedPnl = row.pnl_pct ?? row.pnl_percent;
  const pnl = storedPnl == null ? leveragedPnlPct(direction, entry, current, leverage, feePct) : Number(storedPnl);
  return {
    id: row.id,
    symbol: row.symbol,
    displayName: row.display_name || row.symbol,
    direction,
    timeframe: row.timeframe,
    candleTime: candleUnix(row.candle_time),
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
    leverage,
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
    hitPrice: row.hit_price == null ? (row.exit_price == null ? null : Number(row.exit_price)) : Number(row.hit_price),
    exitPrice: row.exit_price == null ? (row.hit_price == null ? null : Number(row.hit_price)) : Number(row.exit_price),
    pnlPercent: isOpenStatus(status) ? leveragedPnlPct(direction, entry, current, leverage, feePct) : Number(pnl),
    liquidationPrice,
    slBeyondLiquidation:
      row.sl_beyond_liquidation == null ? slBeyondLiquidation(direction, Number(row.sl), liquidationPrice) : Boolean(row.sl_beyond_liquidation),
    feePct,
    tp1HitAt: iso(row.hit_tp1_at ?? row.tp1_hit_at),
    tp2HitAt: iso(row.hit_tp2_at ?? row.tp2_hit_at),
    tp3HitAt: iso(row.hit_tp3_at ?? row.tp3_hit_at),
    slHitAt: iso(row.hit_sl_at ?? row.sl_hit_at),
    createdAt: new Date(row.created_at).toISOString(),
    closedAt: iso(row.closed_at),
    lastCheckedAt: iso(row.last_checked_at),
    origin: row.origin,
    outcome: tradeOutcome(status),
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

async function findSavedSignal(symbol: string, timeframe: string, candleTime: Date) {
  const rows = await sql<SignalRow>(
    `select * from signals where symbol = $1 and timeframe = $2 and candle_time = $3::timestamptz limit 1`,
    [symbol, timeframe, candleTime.toISOString()],
  );
  return rows[0] ? rowToSignal(rows[0]) : null;
}

function verifySavedRow(row: SignalRow, signal: Signal, candleTime: Date) {
  if (!row?.id) throw new Error(`Signal save verification failed for ${signal.symbol}: missing id`);
  if (row.symbol !== signal.symbol) throw new Error(`Signal save verification failed for ${signal.symbol}: symbol mismatch`);
  if (row.timeframe !== signal.timeframe) {
    throw new Error(`Signal save verification failed for ${signal.symbol}: timeframe mismatch`);
  }
  const savedCandle = new Date(row.candle_time ?? "").toISOString();
  if (savedCandle !== candleTime.toISOString()) {
    throw new Error(`Signal save verification failed for ${signal.symbol}: candle_time mismatch`);
  }
  for (const field of ["entry", "tp1", "tp2", "tp3", "sl"] as const) {
    if (!Number.isFinite(Number(row[field]))) {
      throw new Error(`Signal save verification failed for ${signal.symbol}: ${field} missing`);
    }
  }
  if (!row.created_at) throw new Error(`Signal save verification failed for ${signal.symbol}: created_at missing`);
}

async function insertPaperTrade(saved: HistorySignal) {
  await sql(
    `insert into trades (
      id, signal_id, symbol, side, entry_price, leverage, fee_pct, liquidation_price, sl_beyond_liquidation, status, opened_at, created_at
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,'OPEN',$10::timestamptz,$10::timestamptz)
    on conflict (id) do nothing`,
    [
      `trade:${saved.id}`,
      saved.id,
      saved.symbol,
      saved.direction,
      saved.entry,
      saved.leverage ?? tradingConfig.defaultLeverage,
      tradingConfig.defaultFeePct,
      saved.liquidationPrice ?? null,
      saved.slBeyondLiquidation ?? false,
      saved.createdAt,
    ],
  );
}

export async function persistSignal(signal: Signal, origin: "daily" | "manual"): Promise<HistorySignal> {
  const candleTime = resolveCandleTime(signal);
  const createdAt = new Date().toISOString();
  const leverage = tradingConfig.defaultLeverage;
  const liquidationPrice = estimateLiquidationPrice(signal.direction, signal.entry, leverage);
  const slBeyond = slBeyondLiquidation(signal.direction, signal.sl, liquidationPrice);
  const key = dayKey(candleTime);

  const inserted = await withDbRetry(() =>
    sql<SignalRow>(
      `insert into signals (
        id, symbol, display_name, direction, side, timeframe, candle_time, entry, entry_price, entry_low, entry_high,
        tp1, tp2, tp3, sl, tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence,
        leverage, leverage_min, leverage_max, reasons, indicators, status, last_price, current_price, source, origin, day_key,
        price_scale, grade, confluence, pnl_percent, pnl_pct, created_at, updated_at, last_checked_at,
        liquidation_price, sl_beyond_liquidation, fee_pct
      ) values (
        $1,$2,$3,$4,$5,$6,$7::timestamptz,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,
        $22,$23,$24,$25::jsonb,$26::jsonb,
        'ACTIVE',$27,$28,$29,$30,$31,$32,$33,$34,0,0,$35::timestamptz,$35::timestamptz,$35::timestamptz,
        $36,$37,$38
      )
      on conflict (symbol, timeframe, candle_time) do nothing
      returning *`,
      [
        signal.id,
        signal.symbol,
        signal.displayName,
        signal.direction,
        signal.direction,
        signal.timeframe,
        candleTime.toISOString(),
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
        leverage,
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
        createdAt,
        liquidationPrice,
        slBeyond,
        tradingConfig.defaultFeePct,
      ],
    ),
  );

  let row = inserted[0];
  const created = Boolean(row);
  if (!row) {
    const existing = await withDbRetry(() =>
      sql<SignalRow>(
        `select * from signals where symbol = $1 and timeframe = $2 and candle_time = $3::timestamptz limit 1`,
        [signal.symbol, signal.timeframe, candleTime.toISOString()],
      ),
    );
    row = existing[0];
  }
  if (!row) {
    throw new Error(`Signal save verification failed for ${signal.symbol}: row was not found after insert`);
  }
  verifySavedRow(row, signal, candleTime);

  const saved = rowToSignal(row);
  if (created) {
    await withDbRetry(() => writeHistorySnapshot(saved));
    await withDbRetry(() =>
      logEvent(saved.id, "CREATED", "ACTIVE", saved.entry, 0, { symbol: saved.symbol, origin, candleTime: candleTime.toISOString() }, saved.createdAt),
    );
    await withDbRetry(() => insertPaperTrade(saved));
  }
  return saved;
}

export async function persistSignals(signals: Signal[], origin: "daily" | "manual") {
  const saved: HistorySignal[] = [];
  for (const signal of signals) {
    saved.push(await persistSignal(signal, origin));
  }
  return saved;
}

const defaultFeed: HitCheckFeed = {
  getTickers,
  getMinuteKlines: async (symbol, startUnix) => {
    const result = await getMinuteKlines(symbol, startUnix);
    return result.data;
  },
};

async function closeTrade(signalId: string, exitPrice: number, pnl: number, feePct: number, closedAt: string, status: string) {
  const gross = Number((pnl + feePct).toFixed(4));
  await sql(
    `update trades
     set exit_price = $2, gross_pnl_pct = $3, net_pnl_pct = $4, fee_pct = $5, status = $6,
         closed_at = $7::timestamptz
     where signal_id = $1`,
    [signalId, exitPrice, gross, pnl, feePct, status, closedAt],
  );
}

export async function checkHits(options?: { feed?: HitCheckFeed; feePct?: number }) {
  const feePct = options?.feePct ?? tradingConfig.defaultFeePct;
  const feed = options?.feed ?? defaultFeed;
  const open = await sql<SignalRow>(
    `select * from signals
     where closed_at is null
       and status in ('ACTIVE', 'TP1_HIT', 'TP2_HIT', 'Active', 'TP1 Hit', 'TP2 Hit')
     order by created_at asc`,
  );
  if (!open.length) return { checked: 0, updated: 0, events: 0 };

  const tickers = await feed.getTickers();
  const priceMap = new Map(tickers.data.map((t) => [t.symbol, t]));
  const klineMap = new Map<string, MinuteCandle[]>();
  const symbols = [...new Set(open.map((s) => s.symbol))];
  for (const symbol of symbols) {
    const starts = open
      .filter((row) => row.symbol === symbol)
      .map((row) => {
        const created = creationMinuteUnix(new Date(row.created_at).toISOString());
        const last = row.last_checked_at ? creationMinuteUnix(new Date(row.last_checked_at).toISOString()) : created;
        return Math.min(created, last);
      });
    const startUnix = Math.min(...starts);
    try {
      klineMap.set(symbol, await feed.getMinuteKlines(symbol, startUnix));
    } catch (error) {
      console.error("[checkHits] 1m klines failed", symbol, error instanceof Error ? error.message : error);
      klineMap.set(symbol, []);
    }
  }

  let updated = 0;
  let events = 0;
  for (const row of open) {
    const ticker = priceMap.get(row.symbol);
    const lastPrice = ticker?.lastPrice ?? Number(row.current_price ?? row.last_price ?? row.entry);
    const markPrice = ticker?.fairPrice ?? ticker?.indexPrice ?? null;
    const direction = (row.direction || row.side || "LONG") as Signal["direction"];
    const leverage = Number(row.leverage ?? tradingConfig.defaultLeverage);
    const createdAt = new Date(row.created_at).toISOString();
    const start = creationMinuteUnix(createdAt);
    const candles = (klineMap.get(row.symbol) ?? []).filter((candle) => candle.time >= start);
    console.info(
      JSON.stringify({
        event: "hit_check",
        signalId: row.id,
        symbol: row.symbol,
        status: row.status,
        lastPrice,
        candles: candles.length,
        from: new Date(start * 1000).toISOString(),
      }),
    );
    await logEvent(
      row.id,
      "CHECK",
      canonicalStatus(row.status),
      lastPrice,
      leveragedPnlPct(direction, Number(row.entry_price ?? row.entry), lastPrice, leverage, feePct),
      { symbol: row.symbol, lastPrice, candles: candles.length },
      new Date().toISOString(),
    );
    const result = evaluateHits({
      direction,
      entry: Number(row.entry_price ?? row.entry),
      sl: Number(row.sl),
      tp1: Number(row.tp1),
      tp2: Number(row.tp2),
      tp3: Number(row.tp3),
      createdAt,
      status: row.status,
      tp1HitAt: iso(row.hit_tp1_at ?? row.tp1_hit_at),
      tp2HitAt: iso(row.hit_tp2_at ?? row.tp2_hit_at),
      tp3HitAt: iso(row.hit_tp3_at ?? row.tp3_hit_at),
      slHitAt: iso(row.hit_sl_at ?? row.sl_hit_at),
      candles,
      lastPrice,
      markPrice,
      leverage,
      feePct,
      closeOnAnyTp: true,
    });
    await sql(
      `update signals
       set status = $2, last_price = $3, current_price = $3, hit_price = coalesce($4, hit_price),
           exit_price = case when $10 then coalesce($4, exit_price, hit_price) else exit_price end,
           pnl_percent = $5, pnl_pct = $5, fee_pct = $11,
           tp1_hit_at = coalesce(tp1_hit_at, $6), tp2_hit_at = coalesce(tp2_hit_at, $7),
           tp3_hit_at = coalesce(tp3_hit_at, $8), sl_hit_at = coalesce(sl_hit_at, $9),
           hit_tp1_at = coalesce(hit_tp1_at, $6), hit_tp2_at = coalesce(hit_tp2_at, $7),
           hit_tp3_at = coalesce(hit_tp3_at, $8), hit_sl_at = coalesce(hit_sl_at, $9),
           last_checked_at = $12::timestamptz,
           updated_at = now(), closed_at = case when $10 then coalesce(closed_at, $12::timestamptz) else closed_at end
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
        result.closed,
        feePct,
        result.lastCheckedAt,
      ],
    );
    for (const event of result.events) {
      console.info(
        JSON.stringify({
          event: "status_change",
          signalId: row.id,
          symbol: row.symbol,
          status: event.status,
          hitPrice: event.hitPrice,
          pnlPercent: event.pnlPercent,
          at: event.at,
        }),
      );
      await logEvent(row.id, event.eventType, event.status, event.hitPrice, event.pnlPercent, { symbol: row.symbol }, event.at);
      events += 1;
    }
    if (result.closed && result.exitPrice != null) {
      await closeTrade(row.id, result.exitPrice, result.pnlPercent, feePct, result.closedAt ?? result.lastCheckedAt, result.status);
    }
    const snapshot = rowToSignal({
      ...row,
      status: result.status,
      last_price: result.currentPrice,
      current_price: result.currentPrice,
      hit_price: result.hitPrice ?? row.hit_price,
      exit_price: result.exitPrice ?? row.exit_price,
      pnl_percent: result.pnlPercent,
      pnl_pct: result.pnlPercent,
      fee_pct: feePct,
      tp1_hit_at: result.tp1HitAt,
      tp2_hit_at: result.tp2HitAt,
      tp3_hit_at: result.tp3HitAt,
      sl_hit_at: result.slHitAt,
      hit_tp1_at: result.tp1HitAt,
      hit_tp2_at: result.tp2HitAt,
      hit_tp3_at: result.tp3HitAt,
      hit_sl_at: result.slHitAt,
      closed_at: result.closed ? result.closedAt : row.closed_at,
      last_checked_at: result.lastCheckedAt,
    });
    await writeHistorySnapshot(snapshot);
    if (result.status !== canonicalStatus(row.status) || result.events.length) updated += 1;
  }
  return { checked: open.length, updated, events };
}

export async function summarizeFromDb(feePct: number = tradingConfig.defaultFeePct): Promise<HistorySummary> {
  const rows = await sql<{
    status: string;
    entry: number;
    entry_price: number | null;
    direction: "LONG" | "SHORT";
    side: string | null;
    current_price: number | null;
    last_price: number | null;
    exit_price: number | null;
    hit_price: number | null;
    pnl_pct: number | null;
    leverage: number | null;
    closed_at: string | Date | null;
  }>(`select status, entry, entry_price, direction, side, current_price, last_price, exit_price, hit_price, pnl_pct, leverage, closed_at from signals`);

  const totalSignals = rows.length;
  const activeSignals = rows.filter((row) => row.closed_at == null && isOpenStatus(row.status)).length;
  const tp1Hits = rows.filter((row) => canonicalStatus(row.status) === "TP1_HIT").length;
  const tp2Hits = rows.filter((row) => canonicalStatus(row.status) === "TP2_HIT").length;
  const tp3Hits = rows.filter((row) => canonicalStatus(row.status) === "TP3_HIT").length;
  const slHits = rows.filter((row) => canonicalStatus(row.status) === "SL_HIT").length;
  const tpHits = tp1Hits + tp2Hits + tp3Hits;
  const decided = tpHits + slHits;
  const cumulativePnlPct = rows.reduce((sum, row) => {
    const status = canonicalStatus(row.status);
    const closed = row.closed_at != null || !isOpenStatus(status);
    if (!closed) return sum;
    if (row.pnl_pct != null) {
      const storedFee = tradingConfig.defaultFeePct;
      const gross = Number(row.pnl_pct) + storedFee;
      return sum + (gross - feePct);
    }
    const direction = (row.direction || row.side || "LONG") as Signal["direction"];
    const entry = Number(row.entry_price ?? row.entry);
    const exit = Number(row.exit_price ?? row.hit_price ?? row.current_price ?? row.last_price ?? entry);
    return sum + leveragedPnlPct(direction, entry, exit, Number(row.leverage ?? tradingConfig.defaultLeverage), feePct);
  }, 0);

  return {
    total: totalSignals,
    active: activeSignals,
    closed: totalSignals - activeSignals,
    tpHits,
    tp1Hits,
    tp2Hits,
    tp3Hits,
    slHits,
    hitRate: decided ? tpHits / decided : 0,
    winRate: decided ? (tpHits / decided) * 100 : 0,
    cumulativePnl: Number(cumulativePnlPct.toFixed(4)),
    totalSignals,
    activeSignals,
    cumulativePnlPct: Number(cumulativePnlPct.toFixed(4)),
    feePct,
  };
}

export async function listHistory(options?: { feePct?: number; skipHitCheck?: boolean }) {
  const feePct = options?.feePct ?? tradingConfig.defaultFeePct;
  if (!options?.skipHitCheck) {
    try {
      await checkHits({ feePct });
    } catch (error) {
      console.error("[listHistory] live hit check failed", error instanceof Error ? error.message : error);
    }
  }
  const rows = await sql<SignalRow>(`select * from signals order by created_at desc limit 400`);
  const signals = rows.map((row) => {
    const signal = rowToSignal(row);
    if (!isOpenStatus(signal.status) && signal.exitPrice) {
      signal.pnlPercent = leveragedPnlPct(
        signal.direction,
        signal.entry,
        signal.exitPrice,
        signal.leverage ?? tradingConfig.defaultLeverage,
        feePct,
      );
    } else if (isOpenStatus(signal.status)) {
      signal.pnlPercent = leveragedPnlPct(
        signal.direction,
        signal.entry,
        signal.currentPrice ?? signal.lastPrice,
        signal.leverage ?? tradingConfig.defaultLeverage,
        feePct,
      );
    }
    signal.feePct = feePct;
    return signal;
  });
  const events = await sql<{
    id: string;
    signal_id: string;
    event_type: string;
    status: string;
    hit_price: number | null;
    pnl_percent: number | null;
    created_at: string | Date;
  }>(`select * from signal_events order by created_at desc limit 800`);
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
    summary: await summarizeFromDb(feePct),
  };
}

function mergeSavedLevels(scanned: Signal, saved: HistorySignal): Signal {
  return {
    ...scanned,
    ...saved,
    candles: scanned.candles ?? saved.candles,
    chartSource: scanned.chartSource ?? saved.chartSource,
    amount24: scanned.amount24 ?? saved.amount24,
    volume24: scanned.volume24 ?? saved.volume24,
    range24h: scanned.range24h ?? saved.range24h,
    activityScore: scanned.activityScore ?? saved.activityScore,
    highVolume: scanned.highVolume ?? saved.highVolume,
    fastMover: scanned.fastMover ?? saved.fastMover,
    volumeSurge: scanned.volumeSurge ?? saved.volumeSurge,
    fundingRate: scanned.fundingRate,
    change24h: scanned.change24h,
    lastPrice: saved.currentPrice ?? saved.lastPrice ?? scanned.lastPrice,
    currentPrice: saved.currentPrice ?? scanned.currentPrice,
  };
}

export async function enrichDailySignals(signals: Signal[]) {
  if (!signals.length) return signals;
  await persistSignals(signals, "daily");
  try {
    await checkHits();
  } catch (error) {
    console.error("[enrichDailySignals] hit check failed after save", error instanceof Error ? error.message : error);
  }
  const enriched: Signal[] = [];
  for (const signal of signals) {
    const saved = await findSavedSignal(signal.symbol, signal.timeframe, resolveCandleTime(signal));
    if (!saved) {
      throw new Error(`Saved signal missing after persist for ${signal.symbol} ${signal.timeframe}`);
    }
    enriched.push(mergeSavedLevels(signal, saved));
  }
  return enriched;
}

export function assertImmutableLevelsUntouched(patch: Record<string, unknown>) {
  for (const field of IMMUTABLE_LEVEL_FIELDS) {
    if (field in patch) {
      throw new Error(`signal levels are immutable: ${field} cannot be updated`);
    }
  }
}
