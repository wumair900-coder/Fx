import { loadDashboard } from "@/lib/intelligence";

export const maxDuration = 60;

export async function GET() {
  try {
    const result = await loadDashboard();
    return Response.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Dashboard unavailable";
    return Response.json(
      {
        error: message,
        dashboard: null,
        meta: { source: "fallback", live: false, stale: true, error: message, fetchedAt: new Date().toISOString() },
      },
      { status: 503 },
    );
  }
}
