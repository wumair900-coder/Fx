import { connection } from "next/server";
import { checkHits, listHistory } from "@/lib/store";
import { tradingConfig } from "@/config/trading";

export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET?.trim() ?? "";
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const cronHeader = request.headers.get("x-cron-secret") ?? "";
  return header === `Bearer ${secret}` || cronHeader === secret;
}

async function run(request: Request) {
  await connection();
  if (!authorized(request)) {
    return Response.json({ ok: false, error: "Unauthorized hit-check request" }, { status: 401 });
  }
  try {
    const url = new URL(request.url);
    const feePct = Number(url.searchParams.get("feePct") ?? tradingConfig.defaultFeePct);
    const result = await checkHits({ feePct: Number.isFinite(feePct) ? feePct : tradingConfig.defaultFeePct });
    const history = await listHistory({ feePct: Number.isFinite(feePct) ? feePct : tradingConfig.defaultFeePct, skipHitCheck: true });
    return Response.json({ ok: true, ...result, summary: history.summary, signals: history.signals });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Hit check failed";
    console.error("[cron/check-hits]", message);
    return Response.json({ ok: false, error: message }, { status: 503 });
  }
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
