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
export const MIN_CONFLUENCE_SCORE = envNumber("SIGNAL_MIN_SCORE", 78);
export const MIN_VOLUME_RATIO = envNumber("SIGNAL_MIN_VOLUME_RATIO", 0.9);
export const RSI_LONG_MAX = envNumber("SIGNAL_RSI_LONG_MAX", 70);
export const RSI_SHORT_MIN = envNumber("SIGNAL_RSI_SHORT_MIN", 30);
export const SL_ATR_MIN = envNumber("SIGNAL_SL_ATR_MIN", 0.8);
export const SL_ATR_MULTIPLIER = envNumber("SIGNAL_SL_ATR_MAX", 1.5);
export const SL_ATR_TARGET = envNumber("SIGNAL_SL_ATR_TARGET", 1.2);
export const MAX_SL_PCT = envNumber("SIGNAL_MAX_SL_PCT", 5);
export const STRUCTURE_BUFFER_ATR = envNumber("SIGNAL_STRUCTURE_BUFFER_ATR", 0.1);
export const LIQUIDATION_BUFFER_PCT = envNumber("SIGNAL_LIQ_BUFFER_PCT", 0.4);
export const SIGNAL_MIN_LEVERAGE = envNumber("SIGNAL_MIN_LEVERAGE", 20);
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
