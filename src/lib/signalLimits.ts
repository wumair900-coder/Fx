import { sql } from "./db";
import type { Signal } from "./types";

export const COIN_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const DAILY_SIGNAL_MIN = 20;
export const DAILY_SIGNAL_MAX = 25;

export type LimitSkipReason = "coin_cooldown" | "daily_cap" | "duplicate_batch";

export type LimitedSignal = {
  signal: Signal;
  reason: LimitSkipReason;
};

function strength(signal: Signal) {
  return Number(signal.score ?? signal.confluence ?? signal.confidence ?? 0);
}

export function rankSignalsByStrength(signals: Signal[]) {
  return [...signals].sort(
    (a, b) =>
      strength(b) - strength(a) ||
      (b.activityScore ?? 0) - (a.activityScore ?? 0) ||
      b.rr - a.rr ||
      b.confidence - a.confidence,
  );
}

export async function recentSignalWindow(now = new Date()) {
  const since = new Date(now.getTime() - COIN_COOLDOWN_MS).toISOString();
  const rows = await sql<{ symbol: string; created_at: string | Date }>(
    `select symbol, created_at from signals where created_at >= $1`,
    [since],
  );
  const coins = new Set(rows.map((row) => row.symbol));
  return { since, count: rows.length, coins };
}

export async function selectSignalsForIssue(candidates: Signal[], now = new Date()) {
  const window = await recentSignalWindow(now);
  const remaining = Math.max(0, DAILY_SIGNAL_MAX - window.count);
  const accepted: Signal[] = [];
  const skipped: LimitedSignal[] = [];
  const seen = new Set<string>();

  for (const signal of rankSignalsByStrength(candidates)) {
    if (seen.has(signal.symbol) || window.coins.has(signal.symbol)) {
      skipped.push({
        signal,
        reason: window.coins.has(signal.symbol) ? "coin_cooldown" : "duplicate_batch",
      });
      continue;
    }
    if (accepted.length >= remaining) {
      skipped.push({ signal, reason: "daily_cap" });
      continue;
    }
    seen.add(signal.symbol);
    accepted.push(signal);
  }

  return {
    accepted,
    skipped,
    issuedInWindow: window.count,
    remainingSlots: remaining,
    dailyMin: DAILY_SIGNAL_MIN,
    dailyMax: DAILY_SIGNAL_MAX,
  };
}

export async function coinOnCooldown(symbol: string, now = new Date()) {
  const since = new Date(now.getTime() - COIN_COOLDOWN_MS).toISOString();
  const rows = await sql<{ id: string }>(
    `select id from signals where symbol = $1 and created_at >= $2 limit 1`,
    [symbol, since],
  );
  return Boolean(rows[0]);
}

export async function dailyCapReached(now = new Date()) {
  const window = await recentSignalWindow(now);
  return window.count >= DAILY_SIGNAL_MAX;
}
