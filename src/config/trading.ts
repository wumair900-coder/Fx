export const tradingConfig = {
  defaultLeverage: 20,
  defaultFeePct: 0.1,
  maintenanceMarginPct: 0.5,
  whaleThresholdUsd: 50_000,
  dbSaveMaxRetries: 3,
  backupRetentionDays: 14,
  trackerIntervalMs: 30_000,
} as const;

export type TradingConfig = typeof tradingConfig;
