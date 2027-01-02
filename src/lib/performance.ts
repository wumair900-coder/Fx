import { DEFAULT_FEE_PCT, resolveFeePct } from "../config/trading";
import { sql } from "./db";
import { formatDuration, tradeDurationMs } from "./format";
import { canonicalStatus, isOpenStatus, isTpStatus } from "./hits";
import { feeDragPct } from "./leverage";
import { rowToSignal, type HistorySignal, type SignalRow } from "./store";

export type FinalResult = "WIN" | "LOSS" | "CANCELLED" | null;

export type TradeHistoryRow = HistorySignal & {
  exitPrice: number | null;
  durationMs: number | null;
  durationLabel: string;
  feesPct: number;
  realizedPnlPct: number | null;
  finalResult: FinalResult;
};

export type BucketStats = {
  key: string;
  signals: number;
  wins: number;
  losses: number;
  cancelled: number;
  winRate: number;
  avgPnl: number;
  avgRr: number;
};

export type PeriodStats = {
  period: string;
  signals: number;
  tpHits: number;
  slHits: number;
  cancelled: number;
  winRate: number;
  avgPnl: number;
};

export type PerformanceReport = {
  totalSignals: number;
  tpHits: number;
  tp1Hits: number;
  tp2Hits: number;
  tp3Hits: number;
  slHits: number;
  cancelled: number;
  closedTrades: number;
  winRate: number;
  avgProfit: number;
  avgLoss: number;
  avgPnl: number;
  avgRr: number;
  byCoin: BucketStats[];
  byTimeframe: BucketStats[];
  daily: PeriodStats[];
  weekly: PeriodStats[];
  monthly: PeriodStats[];
  trades: TradeHistoryRow[];
};

function isCancelledStatus(status: string | null | undefined) {
  const canonical = canonicalStatus(status);
  return canonical === "CANCELLED" || canonical === "CLOSED";
}

export function finalResultOf(signal: HistorySignal): FinalResult {
  if (isOpenStatus(signal.status)) return null;
  if (signal.status === "SL_HIT") return "LOSS";
  if (signal.status === "TP3_HIT" || signal.status === "TP_HIT") return "WIN";
  if (isCancelledStatus(signal.status) && signal.result !== "WIN" && signal.result !== "LOSS") return "CANCELLED";
  if (signal.result === "WIN" || signal.result === "LOSS") return signal.result;
  if (isCancelledStatus(signal.status) || signal.status === "TIME_CLOSE") return "CANCELLED";
  return signal.result ?? null;
}

export function decorateTrade(signal: HistorySignal, feePct = DEFAULT_FEE_PCT): TradeHistoryRow {
  const createdAt = signal.createdAt || signal.timestamp;
  const closedAt = signal.closedAt ?? null;
  const durationMs = tradeDurationMs(createdAt, closedAt);
  const fee = resolveFeePct(feePct);
  const closed = !isOpenStatus(signal.status);
  return {
    ...signal,
    createdAt,
    timestamp: createdAt,
    exitPrice: signal.exitPrice ?? signal.closePrice ?? null,
    durationMs,
    durationLabel: durationMs == null ? "—" : formatDuration(durationMs),
    feesPct: feeDragPct(signal.leverage ?? 20, fee),
    realizedPnlPct: closed ? Number(signal.leveragedPnlPct ?? 0) : null,
    finalResult: finalResultOf(signal),
  };
}

function avg(values: number[]) {
  if (!values.length) return 0;
  return Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(4));
}

function bucketize(trades: TradeHistoryRow[], keyOf: (trade: TradeHistoryRow) => string): BucketStats[] {
  const groups = new Map<string, TradeHistoryRow[]>();
  for (const trade of trades) {
    const key = keyOf(trade);
    const list = groups.get(key) ?? [];
    list.push(trade);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .map(([key, rows]) => {
      const closed = rows.filter((row) => row.finalResult === "WIN" || row.finalResult === "LOSS");
      const wins = closed.filter((row) => row.finalResult === "WIN").length;
      const losses = closed.filter((row) => row.finalResult === "LOSS").length;
      const cancelled = rows.filter((row) => row.finalResult === "CANCELLED").length;
      return {
        key,
        signals: rows.length,
        wins,
        losses,
        cancelled,
        winRate: closed.length ? wins / closed.length : 0,
        avgPnl: avg(closed.map((row) => Number(row.realizedPnlPct) || 0)),
        avgRr: avg(rows.map((row) => Number(row.rr) || 0).filter((value) => value > 0)),
      };
    })
    .sort((a, b) => b.signals - a.signals || a.key.localeCompare(b.key));
}

function isoWeekKey(iso: string) {
  const date = new Date(iso);
  const utc = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = utc.getUTCDay() || 7;
  utc.setUTCDate(utc.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((utc.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

function periodize(trades: TradeHistoryRow[], keyOf: (iso: string) => string): PeriodStats[] {
  const groups = new Map<string, TradeHistoryRow[]>();
  for (const trade of trades) {
    const stamp = trade.closedAt || trade.createdAt || trade.timestamp;
    const key = keyOf(stamp);
    const list = groups.get(key) ?? [];
    list.push(trade);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .map(([period, rows]) => {
      const closed = rows.filter((row) => row.finalResult === "WIN" || row.finalResult === "LOSS");
      const wins = closed.filter((row) => row.finalResult === "WIN").length;
      const tpHits = rows.filter((row) => (row.tp1HitAt || isTpStatus(row.status)) && row.status !== "SL_HIT").length;
      const slHits = rows.filter((row) => row.slHitAt || row.status === "SL_HIT").length;
      return {
        period,
        signals: rows.length,
        tpHits,
        slHits,
        cancelled: rows.filter((row) => row.finalResult === "CANCELLED").length,
        winRate: closed.length ? wins / closed.length : 0,
        avgPnl: avg(closed.map((row) => Number(row.realizedPnlPct) || 0)),
      };
    })
    .sort((a, b) => b.period.localeCompare(a.period));
}

export function uniqueSignalsById(signals: HistorySignal[]) {
  const byId = new Map<string, HistorySignal>();
  for (const signal of signals) {
    if (!signal?.id) continue;
    byId.set(signal.id, signal);
  }
  return [...byId.values()];
}

export function buildPerformanceReport(signals: HistorySignal[], feePct = DEFAULT_FEE_PCT): PerformanceReport {
  const trades = uniqueSignalsById(signals).map((signal) => decorateTrade(signal, feePct));
  const tp1Hits = trades.filter((s) => s.tp1HitAt || isTpStatus(s.status)).length;
  const tp2Hits = trades.filter((s) => s.tp2HitAt || s.status === "TP2_HIT" || s.status === "TP3_HIT").length;
  const tp3Hits = trades.filter((s) => s.tp3HitAt || s.status === "TP3_HIT").length;
  const slHits = trades.filter((s) => s.slHitAt || s.status === "SL_HIT").length;
  const tpHits = trades.filter((s) => (s.tp1HitAt || isTpStatus(s.status)) && s.status !== "SL_HIT").length;
  const cancelled = trades.filter((s) => s.finalResult === "CANCELLED").length;
  const decided = trades.filter((s) => s.finalResult === "WIN" || s.finalResult === "LOSS");
  const wins = decided.filter((s) => s.finalResult === "WIN");
  const losses = decided.filter((s) => s.finalResult === "LOSS");
  return {
    totalSignals: trades.length,
    tpHits,
    tp1Hits,
    tp2Hits,
    tp3Hits,
    slHits,
    cancelled,
    closedTrades: decided.length,
    winRate: decided.length ? wins.length / decided.length : 0,
    avgProfit: avg(wins.map((s) => Number(s.realizedPnlPct) || 0)),
    avgLoss: avg(losses.map((s) => Number(s.realizedPnlPct) || 0)),
    avgPnl: avg(decided.map((s) => Number(s.realizedPnlPct) || 0)),
    avgRr: avg(trades.map((s) => Number(s.rr) || 0).filter((value) => value > 0)),
    byCoin: bucketize(trades, (trade) => trade.symbol),
    byTimeframe: bucketize(trades, (trade) => trade.timeframe),
    daily: periodize(trades, (iso) => iso.slice(0, 10)),
    weekly: periodize(trades, isoWeekKey),
    monthly: periodize(trades, (iso) => iso.slice(0, 7)),
    trades,
  };
}

export async function loadPerformanceReport(feePct = DEFAULT_FEE_PCT) {
  const fee = resolveFeePct(feePct);
  const rows = await sql<SignalRow>(
    `select id, symbol, display_name, direction, side, timeframe,
            entry, entry_price, entry_low, entry_high, tp, tp1, tp2, tp3, sl,
            tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence,
            leverage, leverage_min, leverage_max, liquidation_price, sl_beyond_liquidation,
            status, last_price, current_price, hit_price, close_price, pnl_percent, leveraged_pnl,
            source, origin, day_key, price_scale, grade, confluence, score, risk_reward,
            tp1_hit_at, tp2_hit_at, tp3_hit_at, sl_hit_at, created_at, updated_at, closed_at,
            candle_time, last_checked_at, exit_price, fee_pct, close_reason, final_result
     from signals order by created_at desc`,
  );
  return buildPerformanceReport(
    rows.map((row) => rowToSignal(row, fee)),
    fee,
  );
}
