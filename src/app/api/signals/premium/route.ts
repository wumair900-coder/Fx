import { requireTier } from "@/lib/access";
import { listOpenDailySignals } from "@/lib/store";
import type { Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

export async function GET(request: Request) {
  const gate = await requireTier(request, "premium");
  if (gate.response) return gate.response;
  try {
    const tf = (new URL(request.url).searchParams.get("tf") || "1h") as Timeframe;
    if (!TIMEFRAMES.includes(tf)) return Response.json({ error: "Unsupported timeframe" }, { status: 400 });
    const signals = await listOpenDailySignals(tf);
    return Response.json({
      tier: "premium",
      signals,
      note: "Premium signal feed uses the same saved Neon rows as the public terminal. Entry, TP, and SL stay immutable.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load premium signals";
    return Response.json({ error: message }, { status: 500 });
  }
}
