import { runDailyBackupIfDue } from "@/lib/backup";
import { ensureTracker, runMonitorCycle } from "@/lib/tracker";

export const maxDuration = 60;

async function run() {
  ensureTracker();
  try {
    const result = await runMonitorCycle();
    const backup = await runDailyBackupIfDue();
    return Response.json({ ok: true, ...result, backupRan: backup.ran });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Monitor failed";
    console.error(" /api/cron/monitor failed", error);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET() {
  return run();
}

export async function POST() {
  return run();
}
