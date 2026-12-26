import { connection } from "next/server";
import { runDatabaseBackup } from "@/lib/backup";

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
    return Response.json({ ok: false, error: "Unauthorized backup request" }, { status: 401 });
  }
  try {
    const result = await runDatabaseBackup();
    return Response.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Database backup failed";
    console.error("[cron/backup]", message);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
