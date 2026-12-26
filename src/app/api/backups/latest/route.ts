import { latestBackup, runDailyBackupIfDue } from "@/lib/backup";
import { ensureTracker } from "@/lib/tracker";

export const maxDuration = 60;

export async function GET() {
  ensureTracker();
  try {
    await runDailyBackupIfDue();
    const backup = await latestBackup();
    if (!backup) {
      return Response.json({ ok: false, error: "No backup has been created yet" }, { status: 404 });
    }
    return Response.json({ ok: true, ...backup });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to load latest backup";
    console.error("Failed to load latest backup", error);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
}
