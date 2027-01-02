import { DB_SAVE_BACKOFF_MS, DB_SAVE_RETRIES, DEFAULT_FEE_PCT, DEFAULT_LEVERAGE, SIGNAL_MIN_LEVERAGE, resolveFeePct } from "../config/trading";
import { currentOwnerId } from "./auth";
import { sql } from "./db";
import { canonicalStatus, isOpenStatus, isTpStatus, pnlPercent } from "./hits";
import { liquidationPrice, netLeveragedPnlPct, resolveLeverage, slBeyondLiquidation } from "./leverage";
import { publishRejection } from "./signalRisk";
import { classifyFinalResult } from "./resultSections";
import { coinOnCooldown, dailyCapReached, selectSignalsForIssue } from "./signalLimits";
import { cachedRead, clearHotCache } from "./hotCache";
import type { HistorySummary, Signal, SignalEvent, SignalStatus, Timeframe } from "./types";

const LIST_SIGNAL_COLUMNS = `
  id, symbol, display_name, direction, side, timeframe,
  entry, entry_price, entry_low, entry_high, tp, tp1, tp2, tp3, sl,
  tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence,
  leverage, leverage_min, leverage_max, liquidation_price, sl_beyond_liquidation,
  status, last_price, current_price, hit_price, close_price, pnl_percent, leveraged_pnl,
  source, origin, day_key, price_scale, grade, confluence, score, risk_reward,
  tp1_hit_at, tp2_hit_at, tp3_hit_at, sl_hit_at, created_at, updated_at, closed_at,
  candle_time, last_checked_at, exit_price, fee_pct, close_reason, final_result
`;

const MONITOR_SIGNAL_COLUMNS = `
  id, symbol, display_name, direction, timeframe, entry, entry_price, entry_low, entry_high,
  tp1, tp2, tp3, sl, tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence,
  leverage, leverage_min, leverage_max, liquidation_price, sl_beyond_liquidation,
  status, last_price, current_price, hit_price, close_price, pnl_percent, leveraged_pnl,
  source, origin, day_key, price_scale, grade, confluence, score,
  created_at, last_checked_at, candle_time, fee_pct, exit_price, close_reason, final_result,
  tp1_hit_at, tp2_hit_at, tp3_hit_at, sl_hit_at, updated_at, closed_at
`;

const SUMMARY_SIGNAL_COLUMNS = `
  id, status, direction, entry, entry_price, tp1, tp2, tp3, sl,
  current_price, last_price, close_price, exit_price, hit_price, leverage,
  pnl_percent, leveraged_pnl, tp1_hit_at, tp2_hit_at, tp3_hit_at, sl_hit_at,
  created_at, updated_at, closed_at, final_result
`;

export function invalidateSignalReads() {
  clearHotCache("signals:");
}

export type SignalRow = {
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
  tp: number | null;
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
  liquidation_price: number | null;
  sl_beyond_liquidation: boolean | null;
  reasons: string[] | string;
  indicators: Signal["indicators"] | string | null;
  status: string;
  last_price: number | null;
  current_price: number | null;
  hit_price: number | null;
  close_price: number | null;
  pnl_percent: number | null;
  leveraged_pnl: number | null;
  source: string | null;
  origin: string;
  day_key: string;
  price_scale: number | null;
  grade: Signal["grade"] | null;
  confluence: number | null;
  score: number | null;
  tags: string[] | string | null;
  risk_reward: string | null;
  factor_breakdown: Signal["factorBreakdown"] | string | null;
  tp1_hit_at: string | Date | null;
  tp2_hit_at: string | Date | null;
  tp3_hit_at: string | Date | null;
  sl_hit_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
  closed_at: string | Date | null;
  candle_time: number | null;
  last_checked_at: string | Date | null;
  exit_price: number | null;
  fee_pct: number | null;
  close_reason: string | null;
  final_result: string | null;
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

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isDuplicateError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key|unique constraint|signals_open_day_uidx|signals_symbol_tf_candle_uidx|signals_pkey/i.test(message);
}

export function rowToSignal(row: SignalRow, feePct = DEFAULT_FEE_PCT): HistorySignal {
  const status = canonicalStatus(row.status);
  const entry = Number(row.entry_price ?? row.entry);
  const current = Number(row.current_price ?? row.last_price ?? entry);
  const leverage = resolveLeverage(row.leverage);
  const liq = Number(row.liquidation_price ?? liquidationPrice(row.direction, entry, leverage));
  const closePrice =
    row.exit_price == null
      ? row.close_price == null
        ? row.hit_price == null
          ? null
          : Number(row.hit_price)
        : Number(row.close_price)
      : Number(row.exit_price);
  const priceForPnl = closePrice ?? current;
  const fee = resolveFeePct(feePct);
  const closed = status === "TP3_HIT" || status === "SL_HIT" || status === "CLOSED" || status === "TIME_CLOSE" || status === "CANCELLED";
  const closedAt = iso(row.closed_at) || iso(row.sl_hit_at) || iso(row.tp3_hit_at) || (closed ? iso(row.updated_at) : null);
  const leveraged = netLeveragedPnlPct(row.direction, entry, priceForPnl, leverage, fee);
  const result =
    status === "SL_HIT"
      ? "LOSS"
      : status === "TP1_HIT" || status === "TP2_HIT" || status === "TP3_HIT"
        ? "WIN"
        : status === "CLOSED" || status === "TIME_CLOSE"
          ? leveraged > 0
            ? "WIN"
            : "LOSS"
          : status === "CANCELLED"
            ? null
            : null;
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
    leverage,
    leverageMin: Number(row.leverage_min),
    leverageMax: Number(row.leverage_max),
    liquidationPrice: liq,
    slBeyondLiquidation: Boolean(row.sl_beyond_liquidation) || slBeyondLiquidation(row.direction, Number(row.sl), liq),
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
    confluence: row.score ?? row.confluence ?? Number(row.confidence),
    score: row.score ?? row.confluence ?? Number(row.confidence),
    tags: parseJson(row.tags, []),
    riskReward: row.risk_reward ?? undefined,
    factorBreakdown: row.factor_breakdown ? parseJson(row.factor_breakdown, undefined as Signal["factorBreakdown"]) : undefined,
    hitPrice: row.hit_price == null ? null : Number(row.hit_price),
    closePrice,
    exitPrice: closePrice,
    closedAt,
    pnlPercent: row.pnl_percent == null ? pnlPercent(row.direction, entry, priceForPnl) : Number(row.pnl_percent),
    leveragedPnlPct: leveraged,
    feePct: fee,
    candleTime: row.candle_time == null ? undefined : Number(row.candle_time),
    lastCheckedAt: iso(row.last_checked_at),
    result: closed ? result : result,
    tp1HitAt: iso(row.tp1_hit_at),
    tp2HitAt: iso(row.tp2_hit_at),
    tp3HitAt: iso(row.tp3_hit_at),
    slHitAt: iso(row.sl_hit_at),
    createdAt: new Date(row.created_at).toISOString(),
    origin: row.origin,
    closeReason: row.close_reason ?? null,
    finalResult: row.final_result || classifyFinalResult({
      status,
      tp1HitAt: iso(row.tp1_hit_at),
      tp2HitAt: iso(row.tp2_hit_at),
      tp3HitAt: iso(row.tp3_hit_at),
      slHitAt: iso(row.sl_hit_at),
    }),
  };
}

export function overlayPersistedSignal(live: Signal, saved: HistorySignal): Signal {
  return {
    ...live,
    entry: saved.entry,
    entryLow: saved.entryLow,
    entryHigh: saved.entryHigh,
    tp1: saved.tp1,
    tp2: saved.tp2,
    tp3: saved.tp3,
    sl: saved.sl,
    tp1Pct: saved.tp1Pct,
    tp2Pct: saved.tp2Pct,
    tp3Pct: saved.tp3Pct,
    slPct: saved.slPct,
    rr: saved.rr,
    score: saved.score,
    tags: saved.tags,
    riskReward: saved.riskReward,
    factorBreakdown: saved.factorBreakdown,
    reasons: saved.reasons?.length ? saved.reasons : live.reasons,
    grade: saved.grade ?? live.grade,
    confidence: saved.confidence,
    confluence: saved.confluence,
    leverage: saved.leverage,
    leverageMin: saved.leverageMin,
    leverageMax: saved.leverageMax,
    liquidationPrice: saved.liquidationPrice,
    slBeyondLiquidation: saved.slBeyondLiquidation,
    status: saved.status,
    currentPrice: saved.currentPrice,
    lastPrice: saved.lastPrice,
    hitPrice: saved.hitPrice,
    closePrice: saved.closePrice,
    closedAt: saved.closedAt,
    pnlPercent: saved.pnlPercent,
    leveragedPnlPct: saved.leveragedPnlPct,
    tp1HitAt: saved.tp1HitAt,
    tp2HitAt: saved.tp2HitAt,
    tp3HitAt: saved.tp3HitAt,
    slHitAt: saved.slHitAt,
    createdAt: saved.createdAt,
    timestamp: saved.createdAt,
    origin: saved.origin,
    candles: live.candles?.length ? live.candles : saved.candles,
  };
}

async function writeHistorySnapshot(signal: HistorySignal) {
  await sql(
    `insert into signal_history (
      id, symbol, side, timeframe, entry_price, entry_low, entry_high, sl, tp1, tp2, tp3,
      leverage_min, leverage_max, confidence, rr, status, tp1_hit_at, tp2_hit_at, tp3_hit_at, sl_hit_at,
      hit_price, pnl_percent, current_price, grade, confluence, payload, created_at, updated_at,
      leverage, liquidation_price, sl_beyond_liquidation, close_price, closed_at, leveraged_pnl, owner_user_id, final_result
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26::jsonb,$27, now(),
      $28,$29,$30,$31,$32,$33,$34,$35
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
      leverage = excluded.leverage,
      liquidation_price = excluded.liquidation_price,
      sl_beyond_liquidation = excluded.sl_beyond_liquidation,
      close_price = excluded.close_price,
      closed_at = excluded.closed_at,
      leveraged_pnl = excluded.leveraged_pnl,
      final_result = excluded.final_result,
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
      signal.leverage ?? DEFAULT_LEVERAGE,
      signal.liquidationPrice ?? null,
      signal.slBeyondLiquidation ?? false,
      signal.closePrice ?? null,
      signal.closedAt ?? null,
      signal.leveragedPnlPct ?? null,
      await currentOwnerId(),
      classifyFinalResult(signal),
    ],
  );
}

export async function logEvent(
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

export async function writeTrackerLog(entry: {
  cycleId?: string;
  signalId?: string | null;
  eventType: string;
  checkedPrice?: number | null;
  oldStatus?: string | null;
  newStatus?: string | null;
  leveragedPnl?: number | null;
  message: string;
  details?: Record<string, unknown>;
}) {
  const createdAt = new Date().toISOString();
  const id = `${entry.cycleId ?? "cycle"}:${entry.signalId ?? "all"}:${entry.eventType}:${createdAt}:${Math.random().toString(16).slice(2)}`;
  console.log(
    JSON.stringify({
      ts: createdAt,
      scope: "tracker",
      ...entry,
    }),
  );
  await sql(
    `insert into tracker_logs (
      id, cycle_id, signal_id, event_type, checked_price, old_status, new_status, leveraged_pnl, message, details, created_at
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
    [
      id,
      entry.cycleId ?? null,
      entry.signalId ?? null,
      entry.eventType,
      entry.checkedPrice ?? null,
      entry.oldStatus ?? null,
      entry.newStatus ?? null,
      entry.leveragedPnl ?? null,
      entry.message,
      JSON.stringify(entry.details ?? {}),
      createdAt,
    ],
  );
}

function decorateSignal(signal: Signal) {
  const leverage = resolveLeverage(signal.leverage ?? DEFAULT_LEVERAGE);
  const liq = liquidationPrice(signal.direction, signal.entry, leverage);
  return {
    ...signal,
    leverage,
    liquidationPrice: liq,
    slBeyondLiquidation: slBeyondLiquidation(signal.direction, signal.sl, liq),
    leveragedPnlPct: signal.leveragedPnlPct ?? 0,
  };
}

async function insertSignalRow(signal: Signal, origin: "daily" | "manual", createdAt: string, key: string) {
  const decorated = decorateSignal(signal);
  const inserted = await sql<{ id: string }>(
    `insert into signals (
      id, symbol, display_name, direction, side, timeframe, entry, entry_price, entry_low, entry_high,
      tp, tp1, tp2, tp3, sl, tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence,
      leverage, leverage_min, leverage_max, liquidation_price, sl_beyond_liquidation,
      reasons, indicators, status, last_price, current_price, source, origin, day_key,
      price_scale, grade, confluence, pnl_percent, leveraged_pnl, created_at, updated_at,
      candle_time, last_checked_at, fee_pct, owner_user_id, score, tags, risk_reward, factor_breakdown, final_result
    ) values (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,
      $27::jsonb,$28::jsonb,'ACTIVE',$29,$30,$31,$32,$33,$34,$35,$36,0,0,$37,$37,
      $38,$37,$39,$40,$41,$42::jsonb,$43,$44::jsonb,'OPEN'
    )
    returning id`,
    [
      decorated.id,
      decorated.symbol,
      decorated.displayName,
      decorated.direction,
      decorated.direction,
      decorated.timeframe,
      decorated.entry,
      decorated.entry,
      decorated.entryLow,
      decorated.entryHigh,
      decorated.tp1,
      decorated.tp1,
      decorated.tp2,
      decorated.tp3,
      decorated.sl,
      decorated.tp1Pct,
      decorated.tp2Pct,
      decorated.tp3Pct,
      decorated.slPct,
      decorated.rr,
      decorated.confidence,
      decorated.leverage,
      decorated.leverageMin,
      decorated.leverageMax,
      decorated.liquidationPrice,
      decorated.slBeyondLiquidation,
      JSON.stringify(decorated.reasons),
      JSON.stringify(decorated.indicators),
      decorated.lastPrice,
      decorated.currentPrice ?? decorated.lastPrice,
      decorated.source,
      origin,
      key,
      decorated.priceScale,
      decorated.grade ?? null,
      decorated.confluence ?? decorated.confidence,
      createdAt,
      decorated.candleTime ?? Math.floor(new Date(createdAt).getTime() / 1000),
      DEFAULT_FEE_PCT,
      await currentOwnerId(),
      decorated.score ?? decorated.confidence,
      JSON.stringify(decorated.tags ?? []),
      decorated.riskReward ?? null,
      JSON.stringify(decorated.factorBreakdown ?? {}),
    ],
  );
  if (!inserted[0]?.id) {
    throw new Error(`INSERT for ${decorated.id} did not return an id`);
  }
  const verified = await sql<{
    id: string;
    created_at: string | Date;
    leverage: number;
    liquidation_price: number;
    entry: number;
    entry_price: number | null;
    tp1: number;
    tp2: number;
    tp3: number;
    sl: number;
  }>(
    `select id, created_at, leverage, liquidation_price, entry, entry_price, tp1, tp2, tp3, sl from signals where id = $1 limit 1`,
    [decorated.id],
  );
  if (!verified[0]) {
    throw new Error(`Verification failed: signal ${decorated.id} was not found after INSERT`);
  }
  const savedEntry = Number(verified[0].entry_price ?? verified[0].entry);
  if (
    Math.abs(savedEntry - decorated.entry) > 1e-8 ||
    Math.abs(Number(verified[0].tp1) - decorated.tp1) > 1e-8 ||
    Math.abs(Number(verified[0].tp2) - decorated.tp2) > 1e-8 ||
    Math.abs(Number(verified[0].tp3) - decorated.tp3) > 1e-8 ||
    Math.abs(Number(verified[0].sl) - decorated.sl) > 1e-8
  ) {
    throw new Error(`Verification failed: signal ${decorated.id} levels changed during INSERT`);
  }
  if (Math.abs(new Date(verified[0].created_at).getTime() - new Date(createdAt).getTime()) > 1000) {
    throw new Error(`Verification failed: signal ${decorated.id} created_at was not saved`);
  }
  return decorated;
}

export function candleSignalId(symbol: string, timeframe: string, direction: string, candleTime: number) {
  return `${symbol}-${timeframe}-${direction}-${candleTime}`;
}

export async function persistSignals(signals: Signal[], origin: "daily" | "manual") {
  const key = dayKey();
  const saved: HistorySignal[] = [];
  const limited = await selectSignalsForIssue(signals);
  for (const skipped of limited.skipped) {
    console.log(
      JSON.stringify({
        ts: new Date().toISOString(),
        scope: "store",
        event: "signal_limited",
        reason: skipped.reason,
        signalId: skipped.signal.id,
        symbol: skipped.signal.symbol,
      }),
    );
  }
  for (const raw of limited.accepted) {
    const candleTime = raw.candleTime ?? Math.floor(new Date(raw.timestamp || Date.now()).getTime() / 1000);
    let signal = decorateSignal({
      ...raw,
      candleTime,
    });
    if (await coinOnCooldown(signal.symbol)) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          scope: "store",
          event: "signal_limited",
          reason: "coin_cooldown",
          signalId: signal.id,
          symbol: signal.symbol,
        }),
      );
      continue;
    }
    if (await dailyCapReached()) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          scope: "store",
          event: "signal_limited",
          reason: "daily_cap",
          signalId: signal.id,
          symbol: signal.symbol,
        }),
      );
      break;
    }
    const candleDup = await sql<{ id: string }>(
      `select id from signals
       where symbol = $1 and timeframe = $2 and candle_time = $3
       limit 1`,
      [signal.symbol, signal.timeframe, candleTime],
    );
    if (candleDup.length) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          scope: "store",
          event: "duplicate_blocked",
          signalId: signal.id,
          existingId: candleDup[0].id,
          symbol: signal.symbol,
        }),
      );
      const row = await sql<SignalRow>(`select ${LIST_SIGNAL_COLUMNS} from signals where id = $1 limit 1`, [candleDup[0].id]);
      if (row[0]) saved.push(rowToSignal(row[0]));
      continue;
    }
    const existingId = await sql<{ id: string; candle_time: number | null }>(
      `select id, candle_time from signals where id = $1 limit 1`,
      [signal.id],
    );
    if (existingId.length) {
      signal = decorateSignal({
        ...signal,
        id: candleSignalId(signal.symbol, signal.timeframe, signal.direction, candleTime),
      });
    } else {
      const leverage = resolveLeverage(signal.leverage);
      const rejection =
        leverage < Math.floor(SIGNAL_MIN_LEVERAGE)
          ? "min-leverage"
          : publishRejection({
              direction: signal.direction,
              entry: signal.entry,
              sl: signal.sl,
              leverage,
            });
      if (rejection) {
        console.log(
          JSON.stringify({
            ts: new Date().toISOString(),
            scope: "store",
            event: "signal_rejected",
            reason: rejection,
            signalId: signal.id,
            symbol: signal.symbol,
          }),
        );
        continue;
      }
    }

    const createdAt = signal.timestamp && !Number.isNaN(new Date(signal.timestamp).getTime())
      ? new Date(signal.timestamp).toISOString()
      : new Date().toISOString();

    let lastError: unknown;
    let persisted: Signal | null = null;
    for (let attempt = 1; attempt <= DB_SAVE_RETRIES; attempt += 1) {
      try {
        persisted = await insertSignalRow(signal, origin, createdAt, key);
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
        if (isDuplicateError(error)) {
          console.error(
            JSON.stringify({
              ts: new Date().toISOString(),
              scope: "store",
              event: "duplicate_blocked",
              signalId: signal.id,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
          persisted = null;
          lastError = null;
          break;
        }
        console.error(
          JSON.stringify({
            ts: new Date().toISOString(),
            scope: "store",
            event: "save_failed",
            signalId: signal.id,
            attempt,
            retries: DB_SAVE_RETRIES,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
        if (attempt < DB_SAVE_RETRIES) await sleep(DB_SAVE_BACKOFF_MS[attempt - 1] ?? 1500);
      }
    }
    if (lastError) {
      throw lastError instanceof Error ? lastError : new Error(String(lastError));
    }
    if (!persisted) continue;

    const snapshot: HistorySignal = {
      ...persisted,
      status: "ACTIVE",
      createdAt,
      origin,
      currentPrice: persisted.lastPrice,
      pnlPercent: 0,
      leveragedPnlPct: 0,
    };
    await writeHistorySnapshot(snapshot);
    await logEvent(signal.id, "CREATED", "ACTIVE", signal.entry, 0, { symbol: signal.symbol, origin, leverage: persisted.leverage }, createdAt);
    const { alertNewSignal } = await import("./alerts");
    await alertNewSignal({
      id: persisted.id,
      symbol: persisted.symbol,
      direction: persisted.direction,
      timeframe: persisted.timeframe,
      entry: persisted.entry,
    }).catch((error) => {
      console.error("New-signal alert failed", error);
    });
    saved.push(snapshot);
  }
  if (saved.length) invalidateSignalReads();
  return saved;
}

export async function listOpenSignals() {
  const rows = await sql<SignalRow>(
    `select ${MONITOR_SIGNAL_COLUMNS} from signals
     where status in ('ACTIVE', 'OPEN', 'TP1_HIT', 'TP2_HIT', 'Active', 'TP1 Hit', 'TP2 Hit')
     order by created_at asc`,
  );
  return rows;
}

export async function listOpenHistorySignals(feePct = DEFAULT_FEE_PCT) {
  return cachedRead(`signals:open-all:${feePct}`, 8_000, async () => {
    const rows = await sql<SignalRow>(
      `select ${LIST_SIGNAL_COLUMNS} from signals
       where status in ('ACTIVE', 'OPEN', 'TP1_HIT', 'TP2_HIT', 'Active', 'TP1 Hit', 'TP2 Hit')
       order by created_at desc`,
    );
    return rows.map((row) => rowToSignal(row, feePct));
  });
}

export async function listOpenDailySignals(timeframe: Timeframe, feePct = DEFAULT_FEE_PCT) {
  return cachedRead(`signals:open:${timeframe}:${feePct}`, 8_000, async () => {
    const rows = await sql<SignalRow>(
      `select ${LIST_SIGNAL_COLUMNS} from signals
       where timeframe = $1
         and status in ('ACTIVE', 'OPEN', 'TP1_HIT', 'TP2_HIT', 'Active', 'TP1 Hit', 'TP2 Hit')
       order by created_at desc`,
      [timeframe],
    );
    return rows.map((row) => rowToSignal(row, feePct));
  });
}

export async function loadSignalDetail(id: string, feePct = DEFAULT_FEE_PCT) {
  const rows = await sql<SignalRow>(
    `select ${LIST_SIGNAL_COLUMNS}, reasons, indicators, tags, factor_breakdown
     from signals where id = $1 limit 1`,
    [id],
  );
  return rows[0] ? rowToSignal(rows[0], feePct) : null;
}

export async function updateSignalFromHit(row: SignalRow, patch: {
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
  closeReason?: string | null;
}) {
  const closed = patch.status === "SL_HIT" || patch.status === "TP3_HIT" || patch.status === "TIME_CLOSE";
  await sql(
    `update signals
     set status = $2, last_price = $3, current_price = $3, hit_price = coalesce($4, hit_price),
         close_price = coalesce($5, close_price), pnl_percent = $6, leveraged_pnl = $7,
         tp1_hit_at = coalesce(tp1_hit_at, $8), tp2_hit_at = coalesce(tp2_hit_at, $9),
         tp3_hit_at = coalesce(tp3_hit_at, $10), sl_hit_at = coalesce(sl_hit_at, $11),
         updated_at = now(),
         last_checked_at = now(),
         exit_price = coalesce($5, exit_price),
         closed_at = case when $12 then coalesce(closed_at, $13::timestamptz, now()) else closed_at end,
         close_reason = coalesce($14, close_reason),
         final_result = $15
     where id = $1
       and entry = entry and tp1 = tp1 and tp2 = tp2 and tp3 = tp3 and sl = sl`,
    [
      row.id,
      patch.status,
      patch.currentPrice,
      patch.hitPrice,
      patch.closePrice,
      patch.pnlPercent,
      patch.leveragedPnlPct,
      patch.tp1HitAt,
      patch.tp2HitAt,
      patch.tp3HitAt,
      patch.slHitAt,
      closed,
      patch.closedAt,
      patch.closeReason ?? null,
      classifyFinalResult({
        status: patch.status,
        tp1HitAt: patch.tp1HitAt,
        tp2HitAt: patch.tp2HitAt,
        tp3HitAt: patch.tp3HitAt,
        slHitAt: patch.slHitAt,
      }),
    ],
  );
  const snapshot = rowToSignal({
    ...row,
    status: patch.status,
    last_price: patch.currentPrice,
    current_price: patch.currentPrice,
    hit_price: patch.hitPrice ?? row.hit_price,
    close_price: patch.closePrice ?? row.close_price,
    exit_price: patch.closePrice ?? row.exit_price,
    pnl_percent: patch.pnlPercent,
    leveraged_pnl: patch.leveragedPnlPct,
    tp1_hit_at: patch.tp1HitAt,
    tp2_hit_at: patch.tp2HitAt,
    tp3_hit_at: patch.tp3HitAt,
    sl_hit_at: patch.slHitAt,
    closed_at: closed ? patch.closedAt ?? row.closed_at ?? new Date().toISOString() : row.closed_at,
    close_reason: patch.closeReason ?? row.close_reason,
    final_result: classifyFinalResult({
      status: patch.status,
      tp1HitAt: patch.tp1HitAt,
      tp2HitAt: patch.tp2HitAt,
      tp3HitAt: patch.tp3HitAt,
      slHitAt: patch.slHitAt,
    }),
  });
  await writeHistorySnapshot(snapshot);
  invalidateSignalReads();
  return snapshot;
}

export async function touchSignalCheck(id: string, currentPrice: number) {
  await sql(
    `update signals
     set last_price = $2, current_price = $2, last_checked_at = now(), updated_at = now()
     where id = $1`,
    [id, currentPrice],
  );
}

export function summarize(signals: HistorySignal[]): HistorySummary {
  const total = signals.length;
  const active = signals.filter((s) => isOpenStatus(s.status)).length;
  const closed = total - active;
  const tp1Hits = signals.filter((s) => s.tp1HitAt || isTpStatus(s.status)).length;
  const tp2Hits = signals.filter((s) => s.tp2HitAt || s.status === "TP2_HIT" || s.status === "TP3_HIT").length;
  const tp3Hits = signals.filter((s) => s.tp3HitAt || s.status === "TP3_HIT").length;
  const slHits = signals.filter((s) => s.slHitAt || s.status === "SL_HIT").length;
  const tpHits = signals.filter((s) => (s.tp1HitAt || isTpStatus(s.status)) && s.status !== "SL_HIT").length;
  const decided = tpHits + slHits;
  const closedResults = signals.filter((s) => !isOpenStatus(s.status) && (s.result === "WIN" || s.result === "LOSS"));
  const wins = closedResults.filter((s) => s.result === "WIN").length;
  const cumulativePnl = signals.reduce((sum, s) => sum + (Number(s.pnlPercent) || 0), 0);
  const cumulativeLeveragedPnl = signals.reduce((sum, s) => sum + (Number(s.leveragedPnlPct) || 0), 0);
  return {
    total,
    active,
    closed,
    tpHits,
    tp1Hits,
    tp2Hits,
    tp3Hits,
    slHits,
    hitRate: decided ? tpHits / decided : 0,
    winRate: closedResults.length ? wins / closedResults.length : 0,
    cumulativePnl: Number(cumulativePnl.toFixed(4)),
    cumulativeLeveragedPnl: Number(cumulativeLeveragedPnl.toFixed(4)),
  };
}

async function loadHistorySummary(fee: number) {
  return cachedRead(`signals:summary:${fee}`, 15_000, async () => {
    const summaryRows = await sql<SignalRow>(`select ${SUMMARY_SIGNAL_COLUMNS} from signals`);
    const summarySignals = summaryRows.map((row) => rowToSignal(row, fee));
    return { summary: summarize(summarySignals), total: summarySignals.length };
  });
}

export async function listHistory(feePct = DEFAULT_FEE_PCT, page?: { limit?: number; offset?: number }) {
  const fee = resolveFeePct(feePct);
  const limit = page?.limit == null ? null : Math.max(1, Math.min(100, Math.floor(page.limit)));
  const offset = Math.max(0, Math.floor(page?.offset ?? 0));
  const cacheKey = `signals:history:${fee}:${limit ?? "all"}:${offset}`;
  return cachedRead(cacheKey, 8_000, async () => {
    const packed = await loadHistorySummary(fee);
    const rows = limit == null
      ? await sql<SignalRow>(`select ${LIST_SIGNAL_COLUMNS} from signals order by created_at desc`)
      : await sql<SignalRow>(
          `select ${LIST_SIGNAL_COLUMNS} from signals order by created_at desc limit $1 offset $2`,
          [limit, offset],
        );
    const signals = rows.map((row) => rowToSignal(row, fee));
    const events = offset > 0
      ? []
      : await sql<{
          id: string;
          signal_id: string;
          event_type: string;
          status: string;
          hit_price: number | null;
          pnl_percent: number | null;
          created_at: string | Date;
        }>(
          `select id, signal_id, event_type, status, hit_price, pnl_percent, created_at
           from signal_events order by created_at desc limit 40`,
        ).catch((error) => {
          console.error("Failed to load signal events", error);
          return [];
        });
    return {
      signals,
      total: packed.total,
      limit,
      offset,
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
      summary: packed.summary,
    };
  });
}

export async function loadSignalsByDay(key = dayKey(), feePct = DEFAULT_FEE_PCT) {
  const rows = await sql<SignalRow>(
    `select ${LIST_SIGNAL_COLUMNS} from signals where day_key = $1 order by created_at desc`,
    [key],
  );
  return rows.map((row) => rowToSignal(row, feePct));
}

export async function loadDbSummary(feePct = DEFAULT_FEE_PCT) {
  const history = await listHistory(feePct);
  return history.summary;
}

const RESULT_SIGNAL_COLUMNS = `
  id, symbol, display_name, direction, timeframe, entry, entry_price, entry_low, entry_high,
  tp1, tp2, tp3, sl, status, created_at, final_result,
  tp1_hit_at, tp2_hit_at, tp3_hit_at, sl_hit_at, closed_at
`;

const RESULT_CLASS_SQL = `case
  when tp3_hit_at is not null or status in ('TP3_HIT', 'TP_HIT', 'TP3 Hit', 'TP Hit') then 'TP3'
  when tp2_hit_at is not null or status in ('TP2_HIT', 'TP2 Hit') then 'TP2'
  when tp1_hit_at is not null or status in ('TP1_HIT', 'TP1 Hit') then 'TP1'
  when (sl_hit_at is not null or status in ('SL_HIT', 'SL Hit'))
    and tp1_hit_at is null and tp2_hit_at is null and tp3_hit_at is null then 'SL'
  else 'OPEN'
end`;

async function loadResultSection(section: "TP1" | "TP2" | "TP3" | "SL", fee: number, limit: number | null, offset: number) {
  const rows = limit == null
    ? await sql<SignalRow>(
        `select ${RESULT_SIGNAL_COLUMNS} from signals
         where ${RESULT_CLASS_SQL} = $1
         order by created_at desc`,
        [section],
      )
    : await sql<SignalRow>(
        `select ${RESULT_SIGNAL_COLUMNS} from signals
         where ${RESULT_CLASS_SQL} = $1
         order by created_at desc
         limit $2 offset $3`,
        [section, limit, offset],
      );
  return rows.map((row) => rowToSignal(row, fee));
}

export async function listResultSections(feePct = DEFAULT_FEE_PCT, page?: { limit?: number; offset?: number }) {
  const fee = resolveFeePct(feePct);
  const limit = page?.limit == null ? null : Math.max(1, Math.min(100, Math.floor(page.limit)));
  const offset = Math.max(0, Math.floor(page?.offset ?? 0));
  const packed = await cachedRead(`signals:results:${fee}:${limit ?? "all"}:${offset}`, 8_000, async () => {
    const countRows = await sql<{ section: string; n: string | number }>(
      `select ${RESULT_CLASS_SQL} as section, count(*) as n from signals
       group by 1`,
    );
    const counts = { TP1: 0, TP2: 0, TP3: 0, SL: 0 };
    for (const row of countRows) {
      if (row.section === "TP1" || row.section === "TP2" || row.section === "TP3" || row.section === "SL") {
        counts[row.section] = Number(row.n) || 0;
      }
    }
    return {
      sections: {
        TP1: await loadResultSection("TP1", fee, limit, offset),
        TP2: await loadResultSection("TP2", fee, limit, offset),
        TP3: await loadResultSection("TP3", fee, limit, offset),
        SL: await loadResultSection("SL", fee, limit, offset),
      },
      counts,
      limit,
      offset,
    };
  });
  return {
    ...packed,
    rules: {
      classification: "highest_tp_reached",
      tp1: "TP1 was the highest take-profit reached",
      tp2: "TP2 was the highest take-profit reached",
      tp3: "TP3 was reached",
      sl: "Stop loss hit and no take-profit was reached",
    },
  };
}

export async function enrichDailySignals(signals: Signal[], timeframe?: Timeframe) {
  const tf = timeframe ?? signals[0]?.timeframe;
  if (signals.length) {
    await persistSignals(signals, "daily");
  }
  if (!tf) return [];
  const held = await listOpenDailySignals(tf);
  const scannedByKey = new Map(signals.map((signal) => [`${signal.symbol}:${signal.direction}:${signal.timeframe}`, signal]));
  return held.map((saved) => {
    const live = scannedByKey.get(`${saved.symbol}:${saved.direction}:${saved.timeframe}`);
    return live ? overlayPersistedSignal(live, saved) : saved;
  });
}

export async function listTrackerLogs(limit = 200) {
  return sql<{
    id: string;
    cycle_id: string | null;
    signal_id: string | null;
    event_type: string;
    checked_price: number | null;
    old_status: string | null;
    new_status: string | null;
    leveraged_pnl: number | null;
    message: string | null;
    created_at: string | Date;
  }>(
    `select id, cycle_id, signal_id, event_type, checked_price, old_status, new_status, leveraged_pnl, message, created_at
     from tracker_logs order by created_at desc limit $1`,
    [limit],
  );
}
