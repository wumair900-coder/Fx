import { DEFAULT_FEE_PCT, DEFAULT_LEVERAGE, MAINTENANCE_MARGIN_RATE } from "../config/trading";
import { feeDragPct, liquidationPrice, netLeveragedPnlPct, resolveLeverage } from "./leverage";
import type { Direction } from "./types";

export const MIN_LEVERAGE = 1;
export const MAX_LEVERAGE = 20;
export const DEFAULT_UI_LEVERAGE = 20;
export const LEVERAGE_OPTIONS = Array.from({ length: MAX_LEVERAGE - MIN_LEVERAGE + 1 }, (_, i) => MIN_LEVERAGE + i);

export const LEVERAGE_RISK_WARNING =
  "20x leverage significantly increases liquidation risk and is never automatically safe. Higher leverage brings the liquidation price closer to entry and can wipe the posted margin on a small adverse move.";

export function clampLeverage(value?: number | null) {
  const leverage = Number(value);
  if (!Number.isFinite(leverage)) return DEFAULT_UI_LEVERAGE;
  return Math.min(MAX_LEVERAGE, Math.max(MIN_LEVERAGE, Math.round(leverage)));
}

export function riskPercentage(equity: number, riskAmount: number) {
  if (!Number.isFinite(equity) || equity <= 0) throw new Error("Account equity must be greater than 0");
  if (!Number.isFinite(riskAmount) || riskAmount < 0) throw new Error("Risk amount must be 0 or greater");
  return Number(((riskAmount / equity) * 100).toFixed(4));
}

export function riskAmountFromPercent(equity: number, riskPct: number) {
  if (!Number.isFinite(equity) || equity <= 0) throw new Error("Account equity must be greater than 0");
  if (!Number.isFinite(riskPct) || riskPct <= 0) throw new Error("Risk percent must be greater than 0");
  return Number((equity * (riskPct / 100)).toFixed(8));
}

export function positionSize(input: {
  equity: number;
  riskPct: number;
  entry: number;
  sl: number;
  leverage: number;
  direction?: Direction;
}) {
  const equity = Number(input.equity);
  const riskPct = Number(input.riskPct);
  const entry = Number(input.entry);
  const sl = Number(input.sl);
  const leverage = clampLeverage(input.leverage);
  if (![equity, riskPct, entry, sl].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error("Equity, risk %, entry, and stop-loss must be greater than 0");
  }
  if (entry === sl) throw new Error("Entry and stop-loss must be different");
  const direction: Direction = input.direction ?? (sl < entry ? "LONG" : "SHORT");
  if (direction === "LONG" && sl >= entry) throw new Error("LONG stop-loss must be below entry");
  if (direction === "SHORT" && sl <= entry) throw new Error("SHORT stop-loss must be above entry");
  const riskAmount = riskAmountFromPercent(equity, riskPct);
  const stopDistance = Math.abs(entry - sl);
  const qty = riskAmount / stopDistance;
  const notional = qty * entry;
  const margin = notional / leverage;
  const liq = liquidationPrice(direction, entry, leverage);
  return {
    direction,
    leverage,
    riskAmount: Number(riskAmount.toFixed(8)),
    qty: Number(qty.toFixed(8)),
    notional: Number(notional.toFixed(8)),
    margin: Number(margin.toFixed(8)),
    maxLoss: Number((qty * stopDistance).toFixed(8)),
    liquidationPrice: liq,
    slBeyondLiquidation: direction === "LONG" ? sl <= liq : sl >= liq,
    maintenanceMarginRate: MAINTENANCE_MARGIN_RATE,
  };
}

export function stopLossFromRisk(input: {
  entry: number;
  direction: Direction;
  riskAmount: number;
  qty: number;
}) {
  const entry = Number(input.entry);
  const riskAmount = Number(input.riskAmount);
  const qty = Number(input.qty);
  if (![entry, riskAmount, qty].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error("Entry, risk amount, and quantity must be greater than 0");
  }
  const distance = riskAmount / qty;
  const sl = input.direction === "LONG" ? entry - distance : entry + distance;
  if (sl <= 0) throw new Error("Computed stop-loss is not a valid price");
  return {
    sl: Number(sl.toFixed(10)),
    distance: Number(distance.toFixed(10)),
    slPct: Number(((distance / entry) * 100).toFixed(4)),
  };
}

export function takeProfitFromRr(input: {
  entry: number;
  sl: number;
  rr: number;
  direction?: Direction;
}) {
  const entry = Number(input.entry);
  const sl = Number(input.sl);
  const rr = Number(input.rr);
  if (![entry, sl, rr].every((n) => Number.isFinite(n) && n > 0) || entry === sl) {
    throw new Error("Entry, stop-loss, and risk-to-reward must be greater than 0");
  }
  const direction: Direction = input.direction ?? (sl < entry ? "LONG" : "SHORT");
  const distance = Math.abs(entry - sl) * rr;
  const tp = direction === "LONG" ? entry + distance : entry - distance;
  if (tp <= 0) throw new Error("Computed take-profit is not a valid price");
  return {
    direction,
    tp: Number(tp.toFixed(10)),
    rewardDistance: Number(distance.toFixed(10)),
    tpPct: Number(((distance / entry) * 100).toFixed(4)),
  };
}

export function riskToReward(input: { entry: number; sl: number; tp: number; direction?: Direction }) {
  const entry = Number(input.entry);
  const sl = Number(input.sl);
  const tp = Number(input.tp);
  if (![entry, sl, tp].every((n) => Number.isFinite(n) && n > 0)) {
    throw new Error("Entry, stop-loss, and take-profit must be greater than 0");
  }
  const risk = Math.abs(entry - sl);
  const reward = Math.abs(tp - entry);
  if (!risk) throw new Error("Entry and stop-loss must be different");
  const direction: Direction = input.direction ?? (sl < entry ? "LONG" : "SHORT");
  return {
    direction,
    risk: Number(risk.toFixed(10)),
    reward: Number(reward.toFixed(10)),
    rr: Number((reward / risk).toFixed(4)),
    riskPct: Number(((risk / entry) * 100).toFixed(4)),
    rewardPct: Number(((reward / entry) * 100).toFixed(4)),
  };
}

export function leverageSnapshot(input: {
  direction: Direction;
  entry: number;
  leverage: number;
  equity?: number;
  qty?: number;
  target?: number;
  feePct?: number;
}) {
  const leverage = clampLeverage(input.leverage);
  const entry = Number(input.entry);
  if (!Number.isFinite(entry) || entry <= 0) throw new Error("Entry must be greater than 0");
  const qty = Number.isFinite(input.qty) && (input.qty as number) > 0 ? Number(input.qty) : 1;
  const notional = qty * entry;
  const margin = notional / leverage;
  const liq = liquidationPrice(input.direction, entry, leverage);
  const target = Number(input.target);
  const feePct = input.feePct ?? DEFAULT_FEE_PCT;
  const potentialPnlPct = Number.isFinite(target) && target > 0
    ? netLeveragedPnlPct(input.direction, entry, target, leverage, feePct)
    : 0;
  const potentialPnl = Number(((potentialPnlPct / 100) * margin).toFixed(8));
  return {
    leverage,
    margin: Number(margin.toFixed(8)),
    notional: Number(notional.toFixed(8)),
    liquidationPrice: liq,
    liquidationDistancePct: Number((Math.abs(entry - liq) / entry * 100).toFixed(4)),
    potentialPnlPct,
    potentialPnl,
    feeDragPct: feeDragPct(leverage, feePct),
    warning: leverage >= 20 ? LEVERAGE_RISK_WARNING : `Leverage ${leverage}x increases liquidation risk. It is never automatically safe.`,
    defaultLeverage: DEFAULT_LEVERAGE,
    resolvedLeverage: resolveLeverage(leverage),
  };
}
