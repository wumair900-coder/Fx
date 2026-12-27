import { getKlines } from "@/lib/mexc";
import type { ChartTimeframe } from "@/lib/types";
import { CHART_TIMEFRAMES } from "@/lib/types";

export const maxDuration = 30;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const symbol = (url.searchParams.get("symbol") || "").toUpperCase();
    const tfParam = url.searchParams.get("tf") || "1h";
    const timeframe: ChartTimeframe = CHART_TIMEFRAMES.includes(tfParam as ChartTimeframe)
      ? (tfParam as ChartTimeframe)
      : "1h";
    if (!symbol) {
      return Response.json({ error: "symbol is required" }, { status: 400 });
    }
    const klines = await getKlines(symbol, timeframe);
    return Response.json({
      symbol,
      timeframe,
      candles: klines.data,
      meta: klines.meta,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load klines";
    return Response.json(
      {
        error: message,
        candles: [],
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status: 503 },
    );
  }
}
