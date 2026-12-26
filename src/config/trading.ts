export const tradingConfig = {
  defaultLeverage: 20,
  defaultFeePct: 0.1,
  whaleThresholdUsd: 50_000,
  dbSaveMaxRetries: 3,
  backupRetentionDays: 14,
} as const;

export type TradingConfig = typeof tradingConfig;
