import { connection } from "next/server";
import { tradingConfig } from "@/config/trading";
import { listHistory } from "@/lib/store";

export const maxDuration = 60;

export async function GET(request: Request) {
  await connection();
  try {
    const url = new URL(request.url);
    const feeParam = url.searchParams.get("feePct");
    const parsedFee = feeParam == null || feeParam.trim() === "" ? tradingConfig.defaultFeePct : Number(feeParam);
    const feePct = Number.isFinite(parsedFee) && parsedFee >= 0 ? parsedFee : tradingConfig.defaultFeePct;
    const history = await listHistory({ feePct });
    return Response.json(history);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load signal history";
    console.error("[api/signals/history]", message);
    return Response.json({ error: message, signals: [], events: [] }, { status: 503 });
  }
}
