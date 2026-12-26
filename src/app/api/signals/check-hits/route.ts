import { connection } from "next/server";
import { checkHits, listHistory } from "@/lib/store";

export const maxDuration = 60;

async function run() {
  await connection();
  try {
    const result = await checkHits();
    const history = await listHistory();
    return Response.json({ ok: true, ...result, summary: history.summary, signals: history.signals });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Hit check failed";
    console.error("[api/signals/check-hits]", message);
    return Response.json(
      {
        ok: false,
        error: message,
        checked: 0,
        updated: 0,
        events: 0,
        signals: [],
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
      },
      { status: 503 },
    );
  }
}

export async function GET() {
  return run();
}

export async function POST() {
  return run();
}
