import type { HistorySummary, Signal } from "./types";

export type VaultSignal = Signal & { status?: string; createdAt?: string };

const KEY = "mexc-signal-vault-v1";

function canUseStorage() {
  return typeof window !== "undefined" && typeof window.localStorage !== "undefined";
}

export function readVault(): VaultSignal[] {
  if (!canUseStorage()) return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { signals?: VaultSignal[] };
    return Array.isArray(parsed.signals) ? parsed.signals : [];
  } catch {
    return [];
  }
}

export function writeVault(signals: VaultSignal[]) {
  if (!canUseStorage()) return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ savedAt: new Date().toISOString(), signals }));
  } catch {
    // Private mode or quota errors should not break the terminal.
  }
}

function rankStatus(status?: string) {
  if (status === "SL_HIT" || status === "SL Hit") return 5;
  if (status === "TP3_HIT" || status === "TP3 Hit") return 4;
  if (status === "TP2_HIT" || status === "TP2 Hit") return 3;
  if (status === "TP1_HIT" || status === "TP1 Hit") return 2;
  return 1;
}

export function mergeVault(server: VaultSignal[], local: VaultSignal[] = readVault()) {
  const map = new Map<string, VaultSignal>();
  for (const item of [...local, ...server]) {
    if (!item?.id) continue;
    const prev = map.get(item.id);
    if (!prev) {
      map.set(item.id, item);
      continue;
    }
    const preferServer = rankStatus(item.status) >= rankStatus(prev.status);
    map.set(item.id, preferServer ? { ...prev, ...item } : { ...item, ...prev });
  }
  const merged = [...map.values()].sort((a, b) => {
    const at = new Date(a.createdAt || a.timestamp).getTime();
    const bt = new Date(b.createdAt || b.timestamp).getTime();
    return bt - at;
  });
  writeVault(merged);
  return merged;
}

export function summarizeVault(signals: VaultSignal[]): HistorySummary {
  const total = signals.length;
  const statusOf = (s: VaultSignal) => String(s.status || "ACTIVE");
  const active = signals.filter((s) => ["ACTIVE", "OPEN", "Open", "Active", "TP1_HIT", "TP2_HIT", "TP1 Hit", "TP2 Hit"].includes(statusOf(s))).length;
  const tp1Hits = signals.filter((s) => s.tp1HitAt || ["TP1_HIT", "TP2_HIT", "TP3_HIT", "TP1 Hit", "TP2 Hit", "TP3 Hit"].includes(statusOf(s))).length;
  const tp2Hits = signals.filter((s) => s.tp2HitAt || ["TP2_HIT", "TP3_HIT", "TP2 Hit", "TP3 Hit"].includes(statusOf(s))).length;
  const tp3Hits = signals.filter((s) => s.tp3HitAt || statusOf(s) === "TP3_HIT" || statusOf(s) === "TP3 Hit").length;
  const slHits = signals.filter((s) => s.slHitAt || statusOf(s) === "SL_HIT" || statusOf(s) === "SL Hit").length;
  const tpHits = signals.filter((s) => {
    const status = statusOf(s);
    return (s.tp1HitAt || ["TP1_HIT", "TP2_HIT", "TP3_HIT", "TP_HIT", "TP1 Hit", "TP2 Hit", "TP3 Hit", "TP Hit"].includes(status)) && status !== "SL_HIT" && status !== "SL Hit";
  }).length;
  const decided = tpHits + slHits;
  const cumulativePnl = signals.reduce((sum, s) => sum + (Number(s.pnlPercent) || 0), 0);
  const cumulativeLeveragedPnl = signals.reduce((sum, s) => sum + (Number(s.leveragedPnlPct ?? (Number(s.pnlPercent) || 0) * (s.leverage || 20)) || 0), 0);
  return {
    total,
    active,
    closed: total - active,
    tpHits,
    tp1Hits,
    tp2Hits,
    tp3Hits,
    slHits,
    hitRate: decided ? tpHits / decided : 0,
    winRate: decided ? tpHits / decided : 0,
    cumulativePnl: Number(cumulativePnl.toFixed(4)),
    cumulativeLeveragedPnl: Number(cumulativeLeveragedPnl.toFixed(4)),
  };
}

export function historyToCsv(signals: VaultSignal[]) {
  const header = [
    "id",
    "symbol",
    "side",
    "timeframe",
    "status",
    "grade",
    "entry",
    "sl",
    "tp1",
    "tp2",
    "tp3",
    "hitPrice",
    "pnlPercent",
    "currentPrice",
    "createdAt",
    "tp1HitAt",
    "tp2HitAt",
    "tp3HitAt",
    "slHitAt",
  ];
  const rows = signals.map((s) =>
    [
      s.id,
      s.symbol,
      s.direction,
      s.timeframe,
      s.status ?? "ACTIVE",
      s.grade ?? "",
      s.entry,
      s.sl,
      s.tp1,
      s.tp2,
      s.tp3,
      s.hitPrice ?? "",
      s.pnlPercent ?? "",
      s.currentPrice ?? s.lastPrice,
      s.createdAt || s.timestamp,
      s.tp1HitAt ?? "",
      s.tp2HitAt ?? "",
      s.tp3HitAt ?? "",
      s.slHitAt ?? "",
    ]
      .map((value) => `"${String(value).replaceAll('"', '""')}"`)
      .join(","),
  );
  return [header.join(","), ...rows].join("\n");
}

export function downloadText(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
