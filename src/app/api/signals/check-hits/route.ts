import { connection } from "next/server";
import { tradingConfig } from "@/config/trading";
import { checkHits, listHistory } from "@/lib/store";

export const maxDuration = 60;

async function run(request: Request) {
  await connection();
  try {
    const url = new URL(request.url);
    const feeParam = url.searchParams.get("feePct");
    const parsedFee = feeParam == null || feeParam.trim() === "" ? tradingConfig.defaultFeePct : Number(feeParam);
    const safeFee = Number.isFinite(parsedFee) && parsedFee >= 0 ? parsedFee : tradingConfig.defaultFeePct;
    const result = await checkHits({ feePct: safeFee });
    const history = await listHistory({ feePct: safeFee, skipHitCheck: true });
    return Response.json({ ok: true, ...result, summary: history.summary, signals: history.signals });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Hit check failed";
    console.error("[api/signals/check-hits]", message);
    return Response.json({ ok: false, error: message, checked: 0, updated: 0, events: 0, signals: [] }, { status: 503 });
  }
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
