import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { DAILY_BACKUP_INTERVAL_MS } from "../config/trading";
import { sql } from "./db";
import { listHistory, listTrackerLogs, writeTrackerLog } from "./store";

function utcDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

async function backupDir() {
  const candidates = [path.join(process.cwd(), "backups"), "/tmp/umair-fx-backups"];
  for (const dir of candidates) {
    try {
      await mkdir(dir, { recursive: true });
      const probe = path.join(dir, ".write-test");
      await writeFile(probe, "ok");
      return dir;
    } catch {
      // Try the next writable location, including /tmp on read-only hosts.
    }
  }
  return null;
}

export async function latestBackupMeta() {
  const rows = await sql<{
    id: string;
    created_at: string | Date;
    day_key: string;
    path: string | null;
  }>(`select id, created_at, day_key, path from db_backups order by created_at desc limit 1`);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    dayKey: row.day_key,
    path: row.path,
  };
}

export async function latestBackup() {
  const rows = await sql<{
    id: string;
    created_at: string | Date;
    day_key: string;
    path: string | null;
    payload: unknown;
  }>(`select id, created_at, day_key, path, payload from db_backups order by created_at desc limit 1`);
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    createdAt: new Date(row.created_at).toISOString(),
    dayKey: row.day_key,
    path: row.path,
    payload: typeof row.payload === "string" ? JSON.parse(row.payload) : row.payload,
  };
}

const backupLock = globalThis as unknown as { umairFxBackupLock?: Promise<unknown> };

export async function runDailyBackupIfDue(force = false) {
  if (backupLock.umairFxBackupLock) await backupLock.umairFxBackupLock.catch(() => undefined);
  let release: () => void = () => undefined;
  backupLock.umairFxBackupLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    return await runDailyBackupIfDueLocked(force);
  } finally {
    release();
    backupLock.umairFxBackupLock = undefined;
  }
}

async function runDailyBackupIfDueLocked(force = false) {
  const latest = await latestBackupMeta().catch(() => null);
  const lastAt = latest ? new Date(latest.createdAt).getTime() : 0;
  const today = utcDay();
  if (!force && latest?.dayKey === today) {
    return { ran: false, latest };
  }
  if (!force && lastAt && Date.now() - lastAt < DAILY_BACKUP_INTERVAL_MS) {
    return { ran: false, latest };
  }

  const history = await listHistory();
  const events = await sql(
    `select id, signal_id, event_type, status, hit_price, pnl_percent, created_at
     from signal_events order by created_at desc limit 2000`,
  );
  const logs = await listTrackerLogs(500);
  const createdAt = new Date().toISOString();
  const day = utcDay();
  const payload = {
    createdAt,
    signals: history.signals,
    history: history.signals,
    events,
    trackerLogs: logs,
    stats: history.summary,
  };
  const fileName = `signals-backup-${day}.json`;
  const dir = await backupDir();
  const filePath = dir ? path.join(dir, fileName) : null;
  if (filePath) {
    await writeFile(filePath, JSON.stringify(payload, null, 2));
  }
  const id = `backup-${createdAt}`;
  await sql(
    `insert into db_backups (id, created_at, day_key, path, payload)
     values ($1,$2,$3,$4,$5::jsonb)`,
    [id, createdAt, day, filePath, JSON.stringify(payload)],
  );
  await writeTrackerLog({
    eventType: "BACKUP",
    message: `Daily backup saved for ${day}`,
    details: { id, path: filePath, total: history.summary.total },
  });
  return { ran: true, latest: await latestBackupMeta() };
}
