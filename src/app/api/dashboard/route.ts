import { loadDashboard } from "@/lib/intelligence";
import { canReceiveSignals } from "@/lib/signalAccess";
import { userFromRequest } from "@/lib/auth";
import { expireSubscriptions } from "@/lib/subscriptions";

export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    await expireSubscriptions();
    const user = await userFromRequest(request);
    const result = await loadDashboard();
    if (!canReceiveSignals(user) && result.dashboard) {
      return Response.json({
        ...result,
        dashboard: {
          ...result.dashboard,
          totalActiveSignals: 0,
          activeLong: 0,
          activeShort: 0,
          tpHits: 0,
          slHits: 0,
          winRate: 0,
          topPerforming: [],
        },
        paywall: true,
      });
    }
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
