import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { tradingConfig } from "../config/trading";
import { sql } from "./db";

export const BACKUP_TABLES = ["signals", "trades", "whale_events", "price_snapshots"] as const;

export type BackupPayload = {
  createdAt: string;
  tables: Record<(typeof BACKUP_TABLES)[number], Record<string, unknown>[]>;
};

export async function snapshotCoreTables(): Promise<BackupPayload> {
  const tables = {} as BackupPayload["tables"];
  for (const table of BACKUP_TABLES) {
    tables[table] = await sql(`select * from ${table}`);
  }
  return { createdAt: new Date().toISOString(), tables };
}

export async function pruneBackups(retentionDays = tradingConfig.backupRetentionDays) {
  await sql(`delete from db_backups where created_at < now() - ($1::text || ' days')::interval`, [String(retentionDays)]);
}

export async function runDatabaseBackup(options?: { writeFile?: boolean; directory?: string }) {
  const payload = await snapshotCoreTables();
  const id = `backup-${payload.createdAt.replace(/[:.]/g, "-")}`;
  await sql(`insert into db_backups (id, created_at, payload) values ($1, $2::timestamptz, $3::jsonb)`, [
    id,
    payload.createdAt,
    JSON.stringify(payload),
  ]);
  await pruneBackups();

  let filePath: string | null = null;
  if (options?.writeFile) {
    const directory = options.directory ?? path.join(process.cwd(), "backups");
    await mkdir(directory, { recursive: true });
    filePath = path.join(directory, `${id}.json`);
    await writeFile(filePath, JSON.stringify(payload, null, 2), "utf8");
  }

  return {
    id,
    createdAt: payload.createdAt,
    counts: Object.fromEntries(BACKUP_TABLES.map((table) => [table, payload.tables[table].length])),
    filePath,
  };
}
