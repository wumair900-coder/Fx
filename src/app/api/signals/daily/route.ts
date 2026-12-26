import { attachChartCandles, scanDailySignals } from "@/lib/market";
import { enrichDailySignals } from "@/lib/store";
import { ensureTracker, runMonitorCycle } from "@/lib/tracker";
import type { Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const tfParam = url.searchParams.get("tf") || "1h";
    const timeframe: Timeframe = TIMEFRAMES.includes(tfParam as Timeframe) ? (tfParam as Timeframe) : "1h";
    const force = url.searchParams.get("refresh") === "1";
    const result = await scanDailySignals(timeframe, force);
    if (!result.signals.length) {
      return Response.json(
        {
          ...result,
          error: "Daily scan returned no MEXC candle signals",
        },
        { status: 503 },
      );
    }
    ensureTracker();
    let signals = result.signals;
    try {
      signals = await enrichDailySignals(result.signals);
      await runMonitorCycle();
      signals = await enrichDailySignals(result.signals);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to persist or monitor daily signals";
      console.error("Failed to persist or monitor daily signals", error);
      return Response.json({ error: message, signals: [] }, { status: 503 });
    }
    try {
      signals = await attachChartCandles(signals);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to attach live candles";
      console.error(message, error);
      return Response.json({ error: message, signals }, { status: 503 });
    }
    return Response.json({ ...result, signals });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Daily scan failed";
    return Response.json(
      {
        error: message,
        signals: [],
        scanned: 0,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status: 503 },
    );
  }
}
