import { connection } from "next/server";
import { attachChartCandles, scanDailySignals } from "@/lib/market";
import { enrichDailySignals } from "@/lib/store";
import type { Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export const maxDuration = 60;

export async function GET(request: Request) {
  await connection();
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
    let signals = result.signals;
    try {
      signals = await enrichDailySignals(result.signals);
    } catch (error) {
      const persistError = error instanceof Error ? error.message : "Failed to save daily signals";
      console.error("[api/signals/daily] persistence failed", persistError);
      return Response.json(
        {
          ...result,
          signals: result.signals,
          persistError,
          error: persistError,
        },
        { status: 503 },
      );
    }
    try {
      signals = await attachChartCandles(signals);
    } catch {
      // Cards can still refresh candles from /api/klines if the batch attach fails.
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
