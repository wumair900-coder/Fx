import { sql } from "./db";

const ALERT_RETENTION_DAYS = 7;
const TRACKER_RETENTION_DAYS = 3;
const EVENT_RETENTION_DAYS = 7;
const BACKUPS_TO_KEEP = 2;

export type CleanupResult = {
  ran: boolean;
  deleted: {
    appAlerts: number;
    trackerLogs: number;
    signalEvents: number;
    dbBackups: number;
    scanCacheKeys: number;
  };
};

function utcDay(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

async function deleteCount(text: string, params: unknown[] = []) {
  const rows = await sql<{ n: string | number }>(text, params);
  return Number(rows[0]?.n ?? 0);
}

export async function runOpsCleanupIfDue(force = false): Promise<CleanupResult> {
  const today = utcDay();
  if (!force) {
    const saved = await sql<{ value: string }>(`select value from app_settings where key = 'ops_cleanup_day' limit 1`);
    if (saved[0]?.value === today) {
      return {
        ran: false,
        deleted: { appAlerts: 0, trackerLogs: 0, signalEvents: 0, dbBackups: 0, scanCacheKeys: 0 },
      };
    }
  }

  const appAlerts = await deleteCount(
    `with doomed as (
       delete from app_alerts where created_at < now() - ($1::int * interval '1 day') returning 1
     ) select count(*) as n from doomed`,
    [ALERT_RETENTION_DAYS],
  );
  const trackerLogs = await deleteCount(
    `with doomed as (
       delete from tracker_logs where created_at < now() - ($1::int * interval '1 day') returning 1
     ) select count(*) as n from doomed`,
    [TRACKER_RETENTION_DAYS],
  );
  const signalEvents = await deleteCount(
    `with doomed as (
       delete from signal_events where created_at < now() - ($1::int * interval '1 day') returning 1
     ) select count(*) as n from doomed`,
    [EVENT_RETENTION_DAYS],
  );
  const dbBackups = await deleteCount(
    `with doomed as (
       delete from db_backups
       where id not in (select id from db_backups order by created_at desc limit $1)
       returning 1
     ) select count(*) as n from doomed`,
    [BACKUPS_TO_KEEP],
  );
  const scanCacheKeys = await deleteCount(
    `with doomed as (
       delete from app_settings
       where key like 'scan_cache%'
          or key like 'daily_scan%'
          or key like 'scan:%'
       returning 1
     ) select count(*) as n from doomed`,
  );

  await sql(
    `insert into app_settings (key, value, updated_at) values ('ops_cleanup_day', $1, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [today],
  );

  return {
    ran: true,
    deleted: { appAlerts, trackerLogs, signalEvents, dbBackups, scanCacheKeys },
  };
}
