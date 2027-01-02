import {
  CONFLUENCE_WEIGHTS,
  DEFAULT_FEE_PCT,
  DEFAULT_LEVERAGE,
  MAX_SPREAD_PCT,
  MIN_24H_VOLUME_USDT,
  MIN_CONFLUENCE_SCORE,
  MIN_ORDERBOOK_DEPTH_USDT,
  resolveFeePct,
} from "../config/trading";
import { sql } from "./db";
import type { FactorBreakdown } from "./engine";

export type AppSettings = {
  defaultLeverage: number;
  defaultFeePct: number;
  feePct: number;
  minVolume24hUsdt: number;
  maxSpreadPct: number;
  minDepthUsdt: number;
  confluenceWeights: FactorBreakdown;
};

const WEIGHT_KEYS = ["momentum", "trend", "volume", "volatility", "liquidity", "whaleFlow", "higherTimeframe"] as const;

function readNumber(map: Map<string, string>, key: string, fallback: number) {
  if (!map.has(key)) return fallback;
  const value = Number(map.get(key));
  return Number.isFinite(value) ? value : fallback;
}

const SETTINGS_KEYS = [
  "default_leverage",
  "default_fee_pct",
  "min_volume_24h_usdt",
  "max_spread_pct",
  "min_depth_usdt",
  ...WEIGHT_KEYS.map((key) => `weight_${key}`),
];

const settingsCache = globalThis as unknown as { umairFxSettings?: { value: AppSettings; expiresAt: number } };

export function clearSettingsCache() {
  settingsCache.umairFxSettings = undefined;
}

export async function getAppSettings(): Promise<AppSettings> {
  const cached = settingsCache.umairFxSettings;
  if (cached && Date.now() < cached.expiresAt) return cached.value;
  const placeholders = SETTINGS_KEYS.map((_, index) => `$${index + 1}`).join(", ");
  const rows = await sql<{ key: string; value: string }>(
    `select key, value from app_settings where key in (${placeholders})`,
    SETTINGS_KEYS,
  );
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const weights = { ...CONFLUENCE_WEIGHTS } as FactorBreakdown;
  for (const key of WEIGHT_KEYS) {
    weights[key] = readNumber(map, `weight_${key}`, CONFLUENCE_WEIGHTS[key]);
  }
  const fee = resolveFeePct(readNumber(map, "default_fee_pct", DEFAULT_FEE_PCT));
  const settings: AppSettings = {
    defaultLeverage: readNumber(map, "default_leverage", DEFAULT_LEVERAGE) || DEFAULT_LEVERAGE,
    defaultFeePct: fee,
    feePct: fee,
    minVolume24hUsdt: readNumber(map, "min_volume_24h_usdt", MIN_24H_VOLUME_USDT),
    maxSpreadPct: readNumber(map, "max_spread_pct", MAX_SPREAD_PCT),
    minDepthUsdt: readNumber(map, "min_depth_usdt", MIN_ORDERBOOK_DEPTH_USDT),
    confluenceWeights: weights,
  };
  settingsCache.umairFxSettings = { value: settings, expiresAt: Date.now() + 30_000 };
  return settings;
}

async function saveSetting(key: string, value: string) {
  await sql(
    `insert into app_settings (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, value],
  );
}

export async function updateAppSettings(
  input: Partial<AppSettings> & {
    confluenceWeights?: Partial<FactorBreakdown>;
    scalpingModeEnabled?: unknown;
    maxHoldMinutes?: unknown;
    signalCadenceMinutes?: unknown;
  },
) {
  const current = await getAppSettings();
  const next: AppSettings = {
    defaultLeverage: input.defaultLeverage == null ? current.defaultLeverage : Number(input.defaultLeverage),
    defaultFeePct: input.defaultFeePct == null && input.feePct == null ? current.defaultFeePct : Number(input.defaultFeePct ?? input.feePct),
    feePct: 0,
    minVolume24hUsdt: input.minVolume24hUsdt == null ? current.minVolume24hUsdt : Number(input.minVolume24hUsdt),
    maxSpreadPct: input.maxSpreadPct == null ? current.maxSpreadPct : Number(input.maxSpreadPct),
    minDepthUsdt: input.minDepthUsdt == null ? current.minDepthUsdt : Number(input.minDepthUsdt),
    confluenceWeights: { ...current.confluenceWeights, ...(input.confluenceWeights ?? {}) },
  };
  next.feePct = next.defaultFeePct;
  if (!Number.isFinite(next.defaultLeverage) || next.defaultLeverage <= 0) throw new Error("Default leverage must be greater than 0");
  if (!Number.isFinite(next.defaultFeePct) || next.defaultFeePct < 0) throw new Error("Default fee must be 0 or greater");
  if (!Number.isFinite(next.minVolume24hUsdt) || next.minVolume24hUsdt < 0) throw new Error("Minimum 24h volume must be 0 or greater");
  if (!Number.isFinite(next.maxSpreadPct) || next.maxSpreadPct <= 0) throw new Error("Max spread must be greater than 0");
  if (!Number.isFinite(next.minDepthUsdt) || next.minDepthUsdt < 0) throw new Error("Minimum depth must be 0 or greater");
  const weightTotal = WEIGHT_KEYS.reduce((sum, key) => sum + Number(next.confluenceWeights[key]), 0);
  if (WEIGHT_KEYS.some((key) => !Number.isFinite(next.confluenceWeights[key]) || next.confluenceWeights[key] < 0)) {
    throw new Error("Each confluence weight must be 0 or greater");
  }
  if (Math.abs(weightTotal - 100) > 0.001) throw new Error("Confluence weights must sum to 100");

  await saveSetting("default_leverage", String(next.defaultLeverage));
  await saveSetting("default_fee_pct", String(next.defaultFeePct));
  await saveSetting("min_volume_24h_usdt", String(next.minVolume24hUsdt));
  await saveSetting("max_spread_pct", String(next.maxSpreadPct));
  await saveSetting("min_depth_usdt", String(next.minDepthUsdt));
  for (const key of WEIGHT_KEYS) await saveSetting(`weight_${key}`, String(next.confluenceWeights[key]));
  clearSettingsCache();
  return next;
}

export function scannerRulesFromSettings(settings: AppSettings) {
  return {
    minVolume24hUsdt: settings.minVolume24hUsdt,
    maxSpreadPct: settings.maxSpreadPct,
    minDepthUsdt: settings.minDepthUsdt,
    minScore: MIN_CONFLUENCE_SCORE,
    weights: settings.confluenceWeights,
  };
}
