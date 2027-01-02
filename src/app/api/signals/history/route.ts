import { resolveFeePct } from "@/config/trading";
import { requireSignalAccess } from "@/lib/signalAccess";
import { listHistory } from "@/lib/store";
import { ensureTracker, runMonitorCycle } from "@/lib/tracker";

export const maxDuration = 60;

export async function GET(request: Request) {
  const gate = await requireSignalAccess(request);
  if (gate.response) return gate.response;
  ensureTracker();
  try {
    const fee = resolveFeePct(new URL(request.url).searchParams.get("fee"));
    let monitorError: string | null = null;
    try {
      await runMonitorCycle();
    } catch (error) {
      monitorError = error instanceof Error ? error.message : "Monitor cycle failed";
      console.error("History monitor cycle failed", error);
    }
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") || 50);
    const offset = Number(url.searchParams.get("offset") || 0);
    const history = await listHistory(fee, { limit, offset });
    if (monitorError) {
      return Response.json({ ...history, feePct: fee, error: monitorError }, { headers: { "Cache-Control": "private, no-store" } });
    }
    return Response.json({ ...history, feePct: fee }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error && typeof error === "object" && "digest" in error) throw error;
    const message = error instanceof Error ? error.message : "Failed to load signal history";
    console.error("Failed to load signal history", error);
    return Response.json({ error: message }, { status: 503 });
  }
}
