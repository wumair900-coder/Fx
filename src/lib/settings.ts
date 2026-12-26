import {
  CONFLUENCE_WEIGHTS,
  DEFAULT_FEE_PCT,
  DEFAULT_LEVERAGE,
  MAX_SPREAD_PCT,
  MIN_24H_VOLUME_USDT,
  DEFAULT_MAX_HOLD_MINUTES,
  DEFAULT_SCALPING_MODE,
  DEFAULT_SIGNAL_CADENCE_MINUTES,
  MAX_HOLD_MINUTES,
  MIN_CONFLUENCE_SCORE,
  MIN_HOLD_MINUTES,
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
  scalpingModeEnabled: boolean;
  maxHoldMinutes: number;
  signalCadenceMinutes: number;
};

const WEIGHT_KEYS = ["momentum", "trend", "volume", "volatility", "liquidity", "whaleFlow", "higherTimeframe"] as const;

function readBoolean(map: Map<string, string>, key: string, fallback: boolean) {
  if (!map.has(key)) return fallback;
  const value = String(map.get(key)).trim().toLowerCase();
  if (value === "true" || value === "1" || value === "on") return true;
  if (value === "false" || value === "0" || value === "off") return false;
  return fallback;
}

function readHoldMinutes(map: Map<string, string>, key: string, fallback: number) {
  const value = Math.round(readNumber(map, key, fallback));
  if (!Number.isFinite(value) || value < MIN_HOLD_MINUTES || value > MAX_HOLD_MINUTES) return fallback;
  return value;
}

function readNumber(map: Map<string, string>, key: string, fallback: number) {
  if (!map.has(key)) return fallback;
  const value = Number(map.get(key));
  return Number.isFinite(value) ? value : fallback;
}

export async function getAppSettings(): Promise<AppSettings> {
  const rows = await sql<{ key: string; value: string }>(`select key, value from app_settings`);
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const weights = { ...CONFLUENCE_WEIGHTS } as FactorBreakdown;
  for (const key of WEIGHT_KEYS) {
    weights[key] = readNumber(map, `weight_${key}`, CONFLUENCE_WEIGHTS[key]);
  }
  const fee = resolveFeePct(readNumber(map, "default_fee_pct", DEFAULT_FEE_PCT));
  return {
    defaultLeverage: readNumber(map, "default_leverage", DEFAULT_LEVERAGE) || DEFAULT_LEVERAGE,
    defaultFeePct: fee,
    feePct: fee,
    minVolume24hUsdt: readNumber(map, "min_volume_24h_usdt", MIN_24H_VOLUME_USDT),
    maxSpreadPct: readNumber(map, "max_spread_pct", MAX_SPREAD_PCT),
    minDepthUsdt: readNumber(map, "min_depth_usdt", MIN_ORDERBOOK_DEPTH_USDT),
    confluenceWeights: weights,
    scalpingModeEnabled: readBoolean(map, "scalping_mode_enabled", DEFAULT_SCALPING_MODE),
    maxHoldMinutes: readHoldMinutes(map, "max_hold_minutes", DEFAULT_MAX_HOLD_MINUTES),
    signalCadenceMinutes: readHoldMinutes(map, "signal_cadence_minutes", DEFAULT_SIGNAL_CADENCE_MINUTES),
  };
}

async function saveSetting(key: string, value: string) {
  await sql(
    `insert into app_settings (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, value],
  );
}

export async function updateAppSettings(input: Partial<AppSettings> & { confluenceWeights?: Partial<FactorBreakdown> }) {
  const current = await getAppSettings();
  const next: AppSettings = {
    defaultLeverage: input.defaultLeverage == null ? current.defaultLeverage : Number(input.defaultLeverage),
    defaultFeePct: input.defaultFeePct == null && input.feePct == null ? current.defaultFeePct : Number(input.defaultFeePct ?? input.feePct),
    feePct: 0,
    minVolume24hUsdt: input.minVolume24hUsdt == null ? current.minVolume24hUsdt : Number(input.minVolume24hUsdt),
    maxSpreadPct: input.maxSpreadPct == null ? current.maxSpreadPct : Number(input.maxSpreadPct),
    minDepthUsdt: input.minDepthUsdt == null ? current.minDepthUsdt : Number(input.minDepthUsdt),
    confluenceWeights: { ...current.confluenceWeights, ...(input.confluenceWeights ?? {}) },
    scalpingModeEnabled: input.scalpingModeEnabled == null ? current.scalpingModeEnabled : Boolean(input.scalpingModeEnabled),
    maxHoldMinutes: input.maxHoldMinutes == null ? current.maxHoldMinutes : Math.round(Number(input.maxHoldMinutes)),
    signalCadenceMinutes:
      input.signalCadenceMinutes == null ? current.signalCadenceMinutes : Math.round(Number(input.signalCadenceMinutes)),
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
  if (!Number.isInteger(next.maxHoldMinutes) || next.maxHoldMinutes < MIN_HOLD_MINUTES || next.maxHoldMinutes > MAX_HOLD_MINUTES) {
    throw new Error("Max hold must be a whole number of minutes from 5 to 240");
  }
  if (
    !Number.isInteger(next.signalCadenceMinutes) ||
    next.signalCadenceMinutes < MIN_HOLD_MINUTES ||
    next.signalCadenceMinutes > MAX_HOLD_MINUTES
  ) {
    throw new Error("Signal cadence must be a whole number of minutes from 5 to 240");
  }

  await saveSetting("default_leverage", String(next.defaultLeverage));
  await saveSetting("default_fee_pct", String(next.defaultFeePct));
  await saveSetting("min_volume_24h_usdt", String(next.minVolume24hUsdt));
  await saveSetting("max_spread_pct", String(next.maxSpreadPct));
  await saveSetting("min_depth_usdt", String(next.minDepthUsdt));
  for (const key of WEIGHT_KEYS) await saveSetting(`weight_${key}`, String(next.confluenceWeights[key]));
  await saveSetting("scalping_mode_enabled", next.scalpingModeEnabled ? "true" : "false");
  await saveSetting("max_hold_minutes", String(next.maxHoldMinutes));
  await saveSetting("signal_cadence_minutes", String(next.signalCadenceMinutes));
  return next;
}

export async function readSetting(key: string) {
  const rows = await sql<{ value: string }>(`select value from app_settings where key = $1`, [key]);
  return rows[0]?.value ?? null;
}

export async function writeSetting(key: string, value: string) {
  await saveSetting(key, value);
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
