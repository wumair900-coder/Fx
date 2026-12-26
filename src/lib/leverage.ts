import { DEFAULT_FEE_PCT, DEFAULT_LEVERAGE, MAINTENANCE_MARGIN_RATE, resolveFeePct } from "../config/trading";
import type { Direction } from "./types";

export function resolveLeverage(value?: number | null) {
  const leverage = Number(value);
  return Number.isFinite(leverage) && leverage > 0 ? leverage : DEFAULT_LEVERAGE;
}

export function rawMovePct(direction: Direction, entry: number, price: number) {
  if (!entry) return 0;
  return direction === "LONG" ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100;
}

export function leveragedPnlPct(direction: Direction, entry: number, price: number, leverage = DEFAULT_LEVERAGE) {
  return Number((rawMovePct(direction, entry, price) * resolveLeverage(leverage)).toFixed(4));
}

export function feeDragPct(leverage = DEFAULT_LEVERAGE, feePct = DEFAULT_FEE_PCT) {
  return Number((resolveFeePct(feePct) * resolveLeverage(leverage) * 2).toFixed(4));
}

export function netLeveragedPnlPct(
  direction: Direction,
  entry: number,
  price: number,
  leverage = DEFAULT_LEVERAGE,
  feePct = DEFAULT_FEE_PCT,
) {
  return Number((leveragedPnlPct(direction, entry, price, leverage) - feeDragPct(leverage, feePct)).toFixed(4));
}

export function liquidationPrice(direction: Direction, entry: number, leverage = DEFAULT_LEVERAGE) {
  const lev = resolveLeverage(leverage);
  const price =
    direction === "LONG"
      ? entry * (1 - 1 / lev + MAINTENANCE_MARGIN_RATE)
      : entry * (1 + 1 / lev - MAINTENANCE_MARGIN_RATE);
  return Number(price.toFixed(10));
}

export function slBeyondLiquidation(direction: Direction, sl: number, liq: number) {
  return direction === "LONG" ? sl <= liq : sl >= liq;
}

export function formatLeveragedPnl(value: number) {
  const sign = value > 0 ? "+" : "";
  return `${sign}${value.toFixed(2)}%`;
}
