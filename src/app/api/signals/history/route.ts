import { listHistory } from "@/lib/store";

export const maxDuration = 60;

export async function GET() {
  try {
    const history = await listHistory();
    return Response.json(history);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load signal history";
    return Response.json({
      error: message,
      signals: [],
      events: [],
      summary: {
        total: 0,
        active: 0,
        closed: 0,
        tpHits: 0,
        tp1Hits: 0,
        tp2Hits: 0,
        tp3Hits: 0,
        slHits: 0,
        hitRate: 0,
        winRate: 0,
        cumulativePnl: 0,
      },
    });
  }
}
