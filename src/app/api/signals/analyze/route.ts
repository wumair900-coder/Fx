import { analyzeSymbol } from "@/lib/market";
import { requireSignalAccess } from "@/lib/signalAccess";
import { persistSignals } from "@/lib/store";
import { ensureTracker } from "@/lib/tracker";
import type { Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export const maxDuration = 60;

export async function GET(request: Request) {
  const gate = await requireSignalAccess(request);
  if (gate.response) return gate.response;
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
    ensureTracker();
    try {
      const saved = await persistSignals([result.signal], "manual");
      if (!saved.length) {
        return Response.json({
          ...result,
          persisted: false,
          message: "This coin already had a signal in the last 24 hours, or the daily signal cap is full.",
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "Failed to persist analyzed signal";
      console.error("Failed to persist analyzed signal", error);
      return Response.json({ error: message, signal: null }, { status: 503 });
    }
    return Response.json({ ...result, persisted: true });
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
