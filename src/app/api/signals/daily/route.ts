import { attachChartCandles, attachLiveMarket, scanDailySignals } from "@/lib/market";
import { requireSignalAccess } from "@/lib/signalAccess";
import { enrichDailySignals } from "@/lib/store";
import { ensureTracker, runMonitorCycle } from "@/lib/tracker";
import type { Signal, SourceMeta, Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export const maxDuration = 60;

function fallbackMeta(error: string | null): SourceMeta {
  return {
    source: "fallback",
    live: false,
    stale: true,
    error,
    fetchedAt: new Date().toISOString(),
  };
}

export async function GET(request: Request) {
  const gate = await requireSignalAccess(request);
  if (gate.response) return gate.response;

  const url = new URL(request.url);
  const tfParam = url.searchParams.get("tf") || "1h";
  const timeframe: Timeframe = TIMEFRAMES.includes(tfParam as Timeframe) ? (tfParam as Timeframe) : "1h";
  const force = url.searchParams.get("refresh") === "1";

  let scanned: Signal[] = [];
  let scanMeta: SourceMeta | null = null;
  let overview: unknown;
  let scannedCount = 0;
  let scanError: string | null = null;

  try {
    const result = await scanDailySignals(timeframe, force);
    scanned = result.signals;
    scanMeta = result.meta;
    overview = result.overview;
    scannedCount = result.scanned;
  } catch (error) {
    scanError = error instanceof Error ? error.message : "Daily scan failed";
    console.error("Daily scan failed", error);
  }

  ensureTracker();
  let signals: Signal[] = [];
  try {
    signals = await enrichDailySignals(scanned, timeframe);
    await runMonitorCycle();
    signals = await enrichDailySignals([], timeframe);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to persist or monitor daily signals";
    console.error("Failed to persist or monitor daily signals", error);
    try {
      signals = await enrichDailySignals([], timeframe);
    } catch (holdError) {
      console.error("Failed to load saved open signals", holdError);
    }
    scanError = scanError || message;
  }

  try {
    signals = await attachLiveMarket(signals);
    signals = await attachChartCandles(signals);
  } catch (error) {
    console.error("Failed to attach live candles", error);
  }

  return Response.json({
    signals,
    overview,
    scanned: scannedCount,
    meta: scanMeta ?? fallbackMeta(scanError),
    ...(signals.length ? {} : { message: "No pair met the minimum confluence score on this scan" }),
    ...(scanError && !signals.length ? { error: scanError } : {}),
  });
}
