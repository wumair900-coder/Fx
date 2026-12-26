import type { Signal } from "./types";

export type HistoryExportSignal = Signal & { status?: string; createdAt?: string };

export function historyToCsv(signals: HistoryExportSignal[]) {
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
