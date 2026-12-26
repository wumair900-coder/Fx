import { tradingConfig } from "../config/trading";
import type { Direction } from "./types";

export function priceMovePct(direction: Direction, entry: number, price: number) {
  if (!entry) return 0;
  const raw = direction === "LONG" ? ((price - entry) / entry) * 100 : ((entry - price) / entry) * 100;
  return Number(raw.toFixed(6));
}

export function leveragedPnlPct(
  direction: Direction,
  entry: number,
  price: number,
  leverage: number = tradingConfig.defaultLeverage,
  feePct: number = tradingConfig.defaultFeePct,
) {
  const leveraged = priceMovePct(direction, entry, price) * leverage;
  return Number((leveraged - feePct).toFixed(4));
}

export function estimateLiquidationPrice(
  direction: Direction,
  entry: number,
  leverage: number = tradingConfig.defaultLeverage,
  maintenanceMarginPct: number = tradingConfig.maintenanceMarginPct,
) {
  if (!entry || !leverage) return 0;
  const maintenance = maintenanceMarginPct / 100;
  const raw =
    direction === "LONG" ? entry * (1 - 1 / leverage + maintenance) : entry * (1 + 1 / leverage - maintenance);
  return Number(raw.toFixed(10));
}

export function slBeyondLiquidation(
  direction: Direction,
  sl: number,
  liquidationPrice: number,
) {
  if (!Number.isFinite(sl) || !Number.isFinite(liquidationPrice) || liquidationPrice <= 0) return false;
  return direction === "LONG" ? sl <= liquidationPrice : sl >= liquidationPrice;
}

export function tradeOutcome(status: string | null | undefined): "WIN" | "LOSS" | null {
  const value = String(status || "");
  if (value === "TP1_HIT" || value === "TP2_HIT" || value === "TP3_HIT" || value === "TP1 Hit" || value === "TP2 Hit" || value === "TP3 Hit") {
    return "WIN";
  }
  if (value === "SL_HIT" || value === "SL Hit") return "LOSS";
  return null;
}
