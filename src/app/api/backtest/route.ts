import { runHistoricalBacktest } from "@/lib/backtest";
import type { Timeframe } from "@/lib/types";

export const maxDuration = 60;

const ALLOWED: Timeframe[] = ["15m", "1h", "4h"];

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const symbol = (url.searchParams.get("symbol") || "BTC_USDT").toUpperCase();
    const tfParam = (url.searchParams.get("tf") || "1h") as Timeframe;
    if (!ALLOWED.includes(tfParam)) {
      return Response.json({ error: "Backtest timeframe must be 15m, 1h, or 4h" }, { status: 400 });
    }
    if (!symbol.endsWith("_USDT")) {
      return Response.json({ error: "Symbol must be a USDT futures pair such as BTC_USDT" }, { status: 400 });
    }
    const result = await runHistoricalBacktest(symbol, tfParam);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Backtest failed";
    return Response.json({ error: message }, { status: 503 });
  }
}
