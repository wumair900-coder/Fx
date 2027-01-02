import { formatKsaDateTime } from "./ksaTime";

function dynamicPriceDigits(value: number): number {
  const abs = Math.abs(value);
  if (!Number.isFinite(abs) || abs === 0) return 4;
  if (abs >= 1000) return 2;
  if (abs >= 1) return 4;
  if (abs >= 0.01) return 6;
  if (abs >= 0.0001) return 8;
  return 10;
}

export function priceDigits(value: number, scale?: number): number {
  const dynamic = dynamicPriceDigits(value);
  if (Number.isFinite(scale) && (scale as number) > 0) {
    const digits = Math.max(0, Math.min(12, Math.round(scale as number)));
    const abs = Math.abs(value);
    // Exchange scales such as 4 hide PEPE-style prices as 0.0000. Keep enough digits to show a non-zero value.
    if (abs > 0 && Math.round(abs * 10 ** digits) === 0) return Math.max(digits, dynamic);
    return digits;
  }
  return dynamic;
}

export function formatPrice(value: number, scale = 4): string {
  if (!Number.isFinite(value)) return "—";
  const digits = priceDigits(value, scale);
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatPct(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return "—";
  const pct = value * (Math.abs(value) <= 2 ? 100 : 1);
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(digits)}%`;
}

export function formatChangePct(rate: number, digits = 2): string {
  if (!Number.isFinite(rate)) return "—";
  const pct = rate * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(digits)}%`;
}

export function formatFunding(rate: number): string {
  if (!Number.isFinite(rate)) return "—";
  const pct = rate * 100;
  const sign = pct > 0 ? "+" : "";
  return `${sign}${pct.toFixed(4)}%`;
}

export function formatCompact(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(2)}K`;
  return value.toFixed(2);
}

export function formatTime(iso: string): string {
  return formatKsaDateTime(iso);
}

export function tradeCloseLabel(signal: {
  status?: string | null;
  closedAt?: string | null;
  slHitAt?: string | null;
  tp3HitAt?: string | null;
}) {
  const at = signal.closedAt || signal.slHitAt || signal.tp3HitAt;
  if (at) return `Closed: ${formatTime(at)}`;
  const status = String(signal.status || "ACTIVE");
  if (["SL_HIT", "TP3_HIT", "TP_HIT", "CLOSED", "TIME_CLOSE", "CANCELLED", "SL Hit", "TP Hit", "TP3 Hit", "Closed", "15m Time Close", "Time Close", "Cancelled"].includes(status)) return "Closed";
  return "Live / Open";
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "—";
  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) return `${days}d ${hours}h ${minutes}m`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function tradeDurationMs(openedAt: string | null | undefined, closedAt?: string | null, now = Date.now()) {
  if (!openedAt) return null;
  const start = new Date(openedAt).getTime();
  if (Number.isNaN(start)) return null;
  const end = closedAt ? new Date(closedAt).getTime() : now;
  if (Number.isNaN(end)) return null;
  return Math.max(0, end - start);
}

export function signedClass(value: number): string {
  if (value > 0) return "up";
  if (value < 0) return "down";
  return "flat";
}

function displayedLeverageMin(signal: { leverage?: number; leverageMin: number }) {
  if (signal.leverage != null && signal.leverage >= 20) return Math.max(signal.leverageMin, 20);
  return signal.leverageMin;
}

export function copySignalText(signal: {
  symbol: string;
  direction: string;
  timeframe: string;
  entry: number;
  entryLow: number;
  entryHigh: number;
  tp1: number;
  tp2: number;
  tp3: number;
  sl: number;
  tp1Pct: number;
  tp2Pct: number;
  tp3Pct: number;
  slPct: number;
  rr: number;
  confidence: number;
  leverageMin: number;
  leverageMax: number;
  timestamp: string;
  priceScale: number;
  grade?: string;
  shareUrl?: string;
  leverage?: number;
}): string {
  const p = (n: number) => formatPrice(n, signal.priceScale);
  return [
    `UMAIR_FX  |  MEXC FUTURES SIGNAL`,
    `${signal.symbol}  |  ${signal.direction}  |  ${signal.timeframe}`,
    `Entry: ${p(signal.entry)}  (zone ${p(signal.entryLow)} – ${p(signal.entryHigh)})`,
    `TP1: ${p(signal.tp1)}  (${formatPct(signal.tp1Pct / 100)})`,
    `TP2: ${p(signal.tp2)}  (${formatPct(signal.tp2Pct / 100)})`,
    `TP3: ${p(signal.tp3)}  (${formatPct(signal.tp3Pct / 100)})`,
    `SL:  ${p(signal.sl)}  (${formatPct(-Math.abs(signal.slPct) / 100)})`,
    `R:R ${signal.rr.toFixed(2)}   Confluence score ${signal.confidence}/100 (not a win probability)   Leverage ${signal.leverage ?? 20}x (${displayedLeverageMin(signal)}x–${signal.leverageMax}x)`,
    signal.grade ? `Grade: ${signal.grade}` : "",
    `Time: ${signal.timestamp}`,
    signal.shareUrl ? `Open UMAIR_FX: ${signal.shareUrl}` : "",
    `Informational technical analysis only. Not financial advice.`,
  ]
    .filter(Boolean)
    .join("\n");
}
