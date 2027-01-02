import { resolveFeePct } from "@/config/trading";
import { requireSignalAccess } from "@/lib/signalAccess";
import { listResultSections } from "@/lib/store";
import { ensureTracker, runMonitorCycle } from "@/lib/tracker";

export const maxDuration = 60;

export async function GET(request: Request) {
  const gate = await requireSignalAccess(request);
  if (gate.response) return gate.response;
  ensureTracker();
  try {
    await runMonitorCycle().catch((error) => {
      console.error("Result-section monitor cycle failed", error);
    });
    const fee = resolveFeePct(new URL(request.url).searchParams.get("fee"));
    const url = new URL(request.url);
    const limit = Number(url.searchParams.get("limit") || 40);
    const offset = Number(url.searchParams.get("offset") || 0);
    const results = await listResultSections(fee, { limit, offset });
    return Response.json({ ...results, feePct: fee }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load result sections";
    return Response.json({ error: message }, { status: 503 });
  }
}
