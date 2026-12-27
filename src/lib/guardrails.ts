import { sql } from "./db";
import { isOpenStatus } from "./hits";
import { listHistory } from "./store";

export type RiskGuardrails = {
  maxDailyLossPct: number;
  maxOpenTrades: number;
};

export type GuardrailStatus = RiskGuardrails & {
  openTrades: number;
  todayRealizedPnlPct: number;
  todayLossPct: number;
  dailyLossBreached: boolean;
  openTradesBreached: boolean;
  dayKey: string;
};

const DEFAULT_MAX_DAILY_LOSS_PCT = 5;
const DEFAULT_MAX_OPEN_TRADES = 10;

async function readSetting(key: string) {
  const rows = await sql<{ value: string }>(`select value from app_settings where key = $1 limit 1`, [key]);
  return rows[0]?.value ?? null;
}

async function saveSetting(key: string, value: string) {
  await sql(
    `insert into app_settings (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, value],
  );
}

function readPositive(raw: string | null, fallback: number) {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export async function getRiskGuardrails(): Promise<RiskGuardrails> {
  const [loss, open] = await Promise.all([readSetting("max_daily_loss_pct"), readSetting("max_open_trades")]);
  return {
    maxDailyLossPct: readPositive(loss, DEFAULT_MAX_DAILY_LOSS_PCT),
    maxOpenTrades: Math.max(1, Math.round(readPositive(open, DEFAULT_MAX_OPEN_TRADES))),
  };
}

export async function updateRiskGuardrails(input: Partial<RiskGuardrails>) {
  const current = await getRiskGuardrails();
  const next: RiskGuardrails = {
    maxDailyLossPct: input.maxDailyLossPct == null ? current.maxDailyLossPct : Number(input.maxDailyLossPct),
    maxOpenTrades: input.maxOpenTrades == null ? current.maxOpenTrades : Number(input.maxOpenTrades),
  };
  if (!Number.isFinite(next.maxDailyLossPct) || next.maxDailyLossPct <= 0) {
    throw new Error("Maximum daily loss must be greater than 0");
  }
  if (!Number.isFinite(next.maxOpenTrades) || next.maxOpenTrades < 1 || !Number.isInteger(next.maxOpenTrades)) {
    throw new Error("Maximum open trades must be a whole number of 1 or greater");
  }
  await saveSetting("max_daily_loss_pct", String(next.maxDailyLossPct));
  await saveSetting("max_open_trades", String(next.maxOpenTrades));
  return next;
}

function utcDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export async function getGuardrailStatus(): Promise<GuardrailStatus> {
  const settings = await getRiskGuardrails();
  const history = await listHistory();
  const dayKey = utcDayKey();
  const openTrades = history.signals.filter((signal) => isOpenStatus(signal.status)).length;
  const todayClosed = history.signals.filter((signal) => {
    if (!signal.closedAt) return false;
    return signal.closedAt.slice(0, 10) === dayKey;
  });
  const todayRealizedPnlPct = Number(
    todayClosed.reduce((sum, signal) => sum + (Number(signal.leveragedPnlPct) || 0), 0).toFixed(4),
  );
  const todayLossPct = Number(Math.max(0, -todayRealizedPnlPct).toFixed(4));
  return {
    ...settings,
    openTrades,
    todayRealizedPnlPct,
    todayLossPct,
    dailyLossBreached: todayLossPct >= settings.maxDailyLossPct,
    openTradesBreached: openTrades >= settings.maxOpenTrades,
    dayKey,
  };
}
