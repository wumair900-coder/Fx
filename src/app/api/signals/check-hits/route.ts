import { resolveFeePct } from "@/config/trading";
import { requireSignalAccess } from "@/lib/signalAccess";
import { listHistory, listOpenHistorySignals } from "@/lib/store";
import { ensureTracker, runMonitorCycle } from "@/lib/tracker";

export const maxDuration = 60;

async function run(request: Request) {
  const gate = await requireSignalAccess(request);
  if (gate.response) return gate.response;
  ensureTracker();
  try {
    const fee = resolveFeePct(new URL(request.url).searchParams.get("fee"));
    const result = await runMonitorCycle();
    const history = await listHistory(fee, { limit: 1, offset: 0 });
    const signals = await listOpenHistorySignals(fee);
    return Response.json(
      { ok: true, ...result, feePct: fee, summary: history.summary, signals, partial: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    const message = error instanceof Error ? error.message : "Hit check failed";
    console.error("Hit check failed", error);
    return Response.json({ ok: false, error: message }, { status: 503 });
  }
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
