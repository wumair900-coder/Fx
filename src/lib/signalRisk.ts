import {
  LIQUIDATION_BUFFER_PCT,
  SIGNAL_MIN_LEVERAGE,
  MAX_SL_PCT,
  MIN_VOLUME_RATIO,
  RSI_LONG_MAX,
  RSI_SHORT_MIN,
  SL_ATR_MIN,
  SL_ATR_MULTIPLIER,
  SL_ATR_TARGET,
  STRUCTURE_BUFFER_ATR,
  TP_R_MULTIPLES,
} from "../config/trading";
import { liquidationPrice, slBeyondLiquidation } from "./leverage";
import type { Direction } from "./types";

export type SizedLevels = {
  sl: number;
  tp1: number;
  tp2: number;
  tp3: number;
  risk: number;
  slPct: number;
  usedStructure: boolean;
};

export type LevelReject = { reject: string };

function roundTo(value: number, scale: number) {
  const digits = Math.max(0, Math.min(10, scale));
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function slDistancePct(entry: number, sl: number) {
  if (!entry) return 0;
  return (Math.abs(entry - sl) / entry) * 100;
}

export function sizeSignalLevels(input: {
  direction: Direction;
  entry: number;
  atr: number;
  scale: number;
  support?: number;
  resistance?: number;
}): SizedLevels | LevelReject {
  const { direction, entry, atr, scale } = input;
  if (!(entry > 0) || !(atr > 0)) return { reject: "levels" };

  const atrMin = atr * SL_ATR_MIN;
  const atrMax = atr * SL_ATR_MULTIPLIER;
  const capDist = entry * (MAX_SL_PCT / 100);
  if (atrMin > capDist) return { reject: "sl-cap" };

  let dist = Math.min(Math.max(atr * SL_ATR_TARGET, atrMin), atrMax, capDist);
  let usedStructure = false;

  const structure = direction === "LONG" ? input.support : input.resistance;
  if (Number.isFinite(structure)) {
    const beyond =
      direction === "LONG"
        ? (structure as number) - atr * STRUCTURE_BUFFER_ATR
        : (structure as number) + atr * STRUCTURE_BUFFER_ATR;
    const structureOnStopSide = direction === "LONG" ? beyond < entry : beyond > entry;
    if (structureOnStopSide) {
      const structureDist = Math.abs(entry - beyond);
      if (structureDist <= capDist && structureDist > dist) {
        dist = structureDist;
        usedStructure = true;
      } else if (structureDist <= dist && dist <= capDist) {
        usedStructure = true;
      }
    }
  }

  if (dist > capDist) return { reject: "sl-cap" };
  if (dist < atrMin && atrMin <= capDist) dist = Math.min(atrMin, capDist);

  const sl = roundTo(direction === "LONG" ? entry - dist : entry + dist, scale);
  const risk = Math.abs(entry - sl);
  if (!(risk > 0)) return { reject: "levels" };
  const slPct = slDistancePct(entry, sl);
  if (slPct > MAX_SL_PCT + 1e-9) return { reject: "sl-cap" };

  const tp = (multiple: number) =>
    roundTo(direction === "LONG" ? entry + risk * multiple : entry - risk * multiple, scale);

  return {
    sl,
    tp1: tp(TP_R_MULTIPLES[0]),
    tp2: tp(TP_R_MULTIPLES[1]),
    tp3: tp(TP_R_MULTIPLES[2]),
    risk,
    slPct,
    usedStructure,
  };
}

export function liquidationBufferPrice(entry: number) {
  return entry * (LIQUIDATION_BUFFER_PCT / 100);
}

export function stopClearsLiquidation(direction: Direction, entry: number, sl: number, leverage: number) {
  const liq = liquidationPrice(direction, entry, leverage);
  if (slBeyondLiquidation(direction, sl, liq)) return false;
  const buffer = liquidationBufferPrice(entry);
  return direction === "LONG" ? liq <= sl - buffer : liq >= sl + buffer;
}

export function leverageForStop(input: {
  direction: Direction;
  entry: number;
  sl: number;
  maxLeverage: number;
  atrCap: number;
}) {
  const ceiling = Math.max(1, Math.min(Math.floor(input.maxLeverage || 1), Math.floor(input.atrCap || 1)));
  for (let leverage = ceiling; leverage >= 1; leverage -= 1) {
    if (stopClearsLiquidation(input.direction, input.entry, input.sl, leverage)) return leverage;
  }
  return null;
}

export function leverageForNewSignal(input: {
  direction: Direction;
  entry: number;
  sl: number;
  maxLeverage: number;
  atrCap: number;
}): { leverage: number; leverageMin: number } | { reject: string } {
  const exchangeMax = Math.max(1, Math.floor(input.maxLeverage || 1));
  const minLeverage = Math.max(1, Math.floor(SIGNAL_MIN_LEVERAGE));
  if (exchangeMax < minLeverage) return { reject: "leverage-max" };

  const computed = leverageForStop(input);
  if (computed == null) return { reject: "liquidation" };

  const leverage = Math.min(Math.max(computed, minLeverage), exchangeMax);
  if (!stopClearsLiquidation(input.direction, input.entry, input.sl, leverage)) return { reject: "liquidation" };
  return { leverage, leverageMin: minLeverage };
}

export function entryFilterReason(input: {
  direction: Direction;
  rsi: number;
  volumeRatio: number;
  htf: Direction | null;
}) {
  if (!input.htf) return "htf-flat";
  if (input.htf !== input.direction) return input.direction === "LONG" ? "against-4h-long" : "against-4h-short";
  if (!(input.volumeRatio >= MIN_VOLUME_RATIO)) return `volume-ratio:${input.volumeRatio.toFixed(2)}`;
  if (input.direction === "LONG" && input.rsi > RSI_LONG_MAX) return `rsi-extreme:${input.rsi.toFixed(1)}`;
  if (input.direction === "SHORT" && input.rsi < RSI_SHORT_MIN) return `rsi-extreme:${input.rsi.toFixed(1)}`;
  return null;
}

export function publishRejection(input: {
  direction: Direction;
  entry: number;
  sl: number;
  leverage: number;
}) {
  const slPct = slDistancePct(input.entry, input.sl);
  if (slPct > MAX_SL_PCT + 1e-9) return "sl-cap";
  if (!stopClearsLiquidation(input.direction, input.entry, input.sl, input.leverage)) return "liquidation";
  return null;
}
