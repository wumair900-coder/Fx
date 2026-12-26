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

export function resolveFeePct(value?: number | string | null) {
  if (value == null || value === "") return DEFAULT_FEE_PCT;
  const fee = Number(value);
  if (!Number.isFinite(fee) || fee < 0) return DEFAULT_FEE_PCT;
  return fee;
}
