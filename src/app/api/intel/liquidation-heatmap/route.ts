import { loadLiquidationHeatmap } from "@/lib/intelLoaders";

export const maxDuration = 30;

export async function GET(request: Request) {
  try {
    const symbol = new URL(request.url).searchParams.get("symbol");
    const result = await loadLiquidationHeatmap(symbol);
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Liquidation heatmap unavailable";
    const status = message.includes("symbol must") ? 400 : 503;
    return Response.json(
      {
        error: message,
        heatmap: null,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status },
    );
  }
}
