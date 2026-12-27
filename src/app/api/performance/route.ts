import { resolveFeePct } from "@/config/trading";
import { loadPerformanceReport } from "@/lib/performance";

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const fee = resolveFeePct(new URL(request.url).searchParams.get("fee"));
    const report = await loadPerformanceReport(fee);
    return Response.json({ report, feePct: fee });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load performance";
    return Response.json({ error: message }, { status: 500 });
  }
}
