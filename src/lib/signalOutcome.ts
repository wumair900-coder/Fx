import { formatLeveragedPnl } from "./leverage";
import { canonicalStatus, isOpenStatus, isTpStatus } from "./hits";

export type OutcomeKind = "win" | "loss" | "active" | "time";

export type OutcomeSignal = {
  status?: string | null;
  result?: string | null;
  displayStatus?: string | null;
  tp1HitAt?: string | null;
  tp2HitAt?: string | null;
  tp3HitAt?: string | null;
  slHitAt?: string | null;
  closedAt?: string | null;
  leveragedPnlPct?: number | null;
  pnlPercent?: number | null;
  createdAt?: string | null;
  timestamp?: string | null;
};

export type SignalOutcome = {
  kind: OutcomeKind;
  label: string;
  className: string;
  pnlPct: number | null;
};

function highestTpLabel(signal: OutcomeSignal): "TP1" | "TP2" | "TP3" {
  const status = canonicalStatus(signal.status);
  if (signal.tp3HitAt || status === "TP3_HIT" || status === "TP_HIT") return "TP3";
  if (signal.tp2HitAt || status === "TP2_HIT") return "TP2";
  return "TP1";
}

export function isLossOutcome(signal: OutcomeSignal): boolean {
  return canonicalStatus(signal.status) === "SL_HIT" || Boolean(signal.slHitAt);
}

export function isWinOutcome(signal: OutcomeSignal): boolean {
  if (isLossOutcome(signal)) return false;
  return Boolean(signal.tp1HitAt || signal.tp2HitAt || signal.tp3HitAt || isTpStatus(signal.status));
}

export function isActiveOutcome(signal: OutcomeSignal): boolean {
  return isOpenStatus(signal.status) && !isLossOutcome(signal);
}

export function isTimeClosedOutcome(signal: OutcomeSignal): boolean {
  if (isWinOutcome(signal) || isLossOutcome(signal) || isActiveOutcome(signal)) return false;
  const status = canonicalStatus(signal.status);
  return (
    status === "TIME_CLOSE" ||
    status === "CLOSED" ||
    status === "CANCELLED" ||
    Boolean(signal.closedAt)
  );
}

export function outcomeHitTime(signal: OutcomeSignal): number {
  const stamp =
    signal.closedAt ||
    signal.slHitAt ||
    signal.tp3HitAt ||
    signal.tp2HitAt ||
    signal.tp1HitAt ||
    signal.createdAt ||
    signal.timestamp ||
    "";
  const value = Date.parse(stamp);
  return Number.isFinite(value) ? value : 0;
}

export function resolveSignalOutcome(signal: OutcomeSignal): SignalOutcome {
  const pnl =
    signal.leveragedPnlPct ??
    (signal.pnlPercent == null ? null : Number(signal.pnlPercent));
  if (isLossOutcome(signal)) {
    return { kind: "loss", label: "LOSS · SL Hit", className: "outcome-badge outcome-loss", pnlPct: pnl };
  }
  if (isWinOutcome(signal)) {
    return {
      kind: "win",
      label: `WIN · ${highestTpLabel(signal)} Hit`,
      className: "outcome-badge outcome-win",
      pnlPct: pnl,
    };
  }
  if (isTimeClosedOutcome(signal)) {
    const pnlLabel = pnl == null || !Number.isFinite(pnl) ? "" : ` (${formatLeveragedPnl(pnl)})`;
    return {
      kind: "time",
      label: `TIME CLOSED${pnlLabel}`,
      className: "outcome-badge outcome-time",
      pnlPct: pnl,
    };
  }
  return { kind: "active", label: "ACTIVE", className: "outcome-badge outcome-active", pnlPct: pnl };
}

export function countOutcomes<T extends OutcomeSignal>(signals: T[]) {
  return {
    all: signals.length,
    active: signals.filter(isActiveOutcome).length,
    win: signals.filter(isWinOutcome).length,
    loss: signals.filter(isLossOutcome).length,
    time: signals.filter(isTimeClosedOutcome).length,
  };
}
