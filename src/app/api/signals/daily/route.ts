import { scanDailySignals } from "@/lib/market";
import { persistSignals } from "@/lib/store";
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
    try {
      await persistSignals(result.signals, "daily");
    } catch {
      // History persistence must not block live signal delivery.
    }
    return Response.json(result);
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
