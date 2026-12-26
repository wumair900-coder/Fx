function envNumber(name: string, fallback: number, allowZero = false) {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  if (allowZero ? value < 0 : value <= 0) return fallback;
  return value;
}

export const DEFAULT_LEVERAGE = envNumber("DEFAULT_LEVERAGE", 20);
export const MONITOR_INTERVAL_MS = envNumber("MONITOR_INTERVAL_MS", 10_000);
export const DAILY_BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const MAINTENANCE_MARGIN_RATE = 0.005;
export const DEFAULT_FEE_PCT = envNumber("DEFAULT_FEE_PCT", 0.1, true);
export const DB_SAVE_RETRIES = 3;
export const DB_SAVE_BACKOFF_MS = [250, 750, 1500] as const;

export const MIN_24H_VOLUME_USDT = envNumber("MIN_24H_VOLUME_USDT", 5_000_000);
export const MAX_SPREAD_PCT = envNumber("MAX_SPREAD_PCT", 0.25);
export const MIN_ORDERBOOK_DEPTH_USDT = envNumber("MIN_ORDERBOOK_DEPTH_USDT", 25_000);
export const MIN_CONFLUENCE_SCORE = 75;
export const DEFAULT_SCALPING_MODE = true;
export const DEFAULT_MAX_HOLD_MINUTES = 15;
export const MIN_HOLD_MINUTES = 5;
export const MAX_HOLD_MINUTES = 240;
export const DEFAULT_SIGNAL_CADENCE_MINUTES = 15;
export const SCALP_TIME_CLOSE_REASON = "15m scalping time close";
export const SL_ATR_MULTIPLIER = 1.5;
export const TP_R_MULTIPLES = [1, 2, 3] as const;

export const CONFLUENCE_WEIGHTS = {
  momentum: 18,
  trend: 18,
  volume: 14,
  volatility: 12,
  liquidity: 14,
  whaleFlow: 12,
  higherTimeframe: 12,
} as const;

export function confluenceWeightTotal() {
  return Object.values(CONFLUENCE_WEIGHTS).reduce((sum, value) => sum + value, 0);
}

export function resolveFeePct(value?: number | string | null) {
  if (value == null || value === "") return DEFAULT_FEE_PCT;
  const fee = Number(value);
  if (!Number.isFinite(fee) || fee < 0) return DEFAULT_FEE_PCT;
  return fee;
}
