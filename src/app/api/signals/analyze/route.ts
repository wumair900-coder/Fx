import { connection } from "next/server";
import { analyzeSymbol } from "@/lib/market";
import { persistSignal } from "@/lib/store";
import type { Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export const maxDuration = 60;

export async function GET(request: Request) {
  await connection();
  try {
    const url = new URL(request.url);
    const symbol = (url.searchParams.get("symbol") || "").toUpperCase();
    const tfParam = url.searchParams.get("tf") || "1h";
    const timeframe: Timeframe = TIMEFRAMES.includes(tfParam as Timeframe) ? (tfParam as Timeframe) : "1h";
    if (!symbol) return Response.json({ error: "symbol is required" }, { status: 400 });
    const result = await analyzeSymbol(symbol, timeframe);
    if (!result.signal) {
      return Response.json(
        { error: `Not enough closed candles to analyze ${symbol} on ${timeframe}`, meta: result.meta, listing: result.listing },
        { status: 422 },
      );
    }
    try {
      const saved = await persistSignal(result.signal, "manual");
      return Response.json({
        ...result,
        signal: {
          ...result.signal,
          ...saved,
          candles: result.signal.candles,
          chartSource: result.signal.chartSource,
        },
      });
    } catch (error) {
      const persistError = error instanceof Error ? error.message : "Failed to save analyzed signal";
      console.error("[api/signals/analyze] persistence failed", persistError);
      return Response.json(
        {
          error: persistError,
          persistError,
          signal: result.signal,
          listing: result.listing,
          meta: result.meta,
        },
        { status: 503 },
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Analysis failed";
    return Response.json(
      {
        error: message,
        signal: null,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status: 503 },
    );
  }
}
