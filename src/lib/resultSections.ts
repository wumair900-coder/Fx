import { canonicalStatus } from "./hits";

export const RESULT_SECTIONS = ["TP1", "TP2", "TP3", "SL"] as const;
export type ResultSection = (typeof RESULT_SECTIONS)[number];
export type FinalResult = ResultSection | "OPEN" | "TIME_CLOSE" | "CANCELLED";

export type ClassifiableSignal = {
  status?: string | null;
  tp1HitAt?: string | null;
  tp2HitAt?: string | null;
  tp3HitAt?: string | null;
  slHitAt?: string | null;
};

/**
 * Result sections are mutually exclusive and follow the highest take-profit reached.
 * A later stop-loss after TP1/TP2 still belongs in that TP section.
 * SL is only for trades that hit the stop with no take-profit reached.
 */
export function classifyFinalResult(signal: ClassifiableSignal): FinalResult {
  const status = canonicalStatus(signal.status);
  if (signal.tp3HitAt || status === "TP3_HIT" || status === "TP_HIT") return "TP3";
  if (signal.tp2HitAt || status === "TP2_HIT") return "TP2";
  if (signal.tp1HitAt || status === "TP1_HIT") return "TP1";
  if ((signal.slHitAt || status === "SL_HIT") && !signal.tp1HitAt && !signal.tp2HitAt && !signal.tp3HitAt) {
    return "SL";
  }
  if (status === "CANCELLED") return "CANCELLED";
  if (status === "TIME_CLOSE" || status === "CLOSED") return "TIME_CLOSE";
  return "OPEN";
}

export function isResultSection(value: string | null | undefined): value is ResultSection {
  return value === "TP1" || value === "TP2" || value === "TP3" || value === "SL";
}
