import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-cleanup-"));

  const { sql } = await import("../src/lib/db.ts");
  const { runOpsCleanupIfDue } = await import("../src/lib/cleanup.ts");

  await sql(
    `insert into signals (
      id, symbol, direction, timeframe, entry, entry_low, entry_high, tp1, tp2, tp3, sl,
      tp1_pct, tp2_pct, tp3_pct, sl_pct, rr, confidence, leverage_min, leverage_max, reasons, day_key
    ) values ('KEEP_USDT-1h-LONG-1', 'KEEP_USDT', 'LONG', '1h', 100, 100, 100, 102, 104, 106, 98, 2, 4, 6, 2, 2, 80, 1, 20, '[]'::jsonb, '2027-01-02')`,
  );
  await sql(
    `insert into signal_history (
      id, symbol, side, timeframe, entry_price, entry_low, entry_high, sl, tp1, tp2, tp3,
      leverage_min, leverage_max, confidence, rr, status, created_at
    ) values ('KEEP_USDT-1h-LONG-1', 'KEEP_USDT', 'LONG', '1h', 100, 100, 100, 98, 102, 104, 106, 1, 20, 80, 2, 'TP1_HIT', now())`,
  );
  await sql(
    `insert into users (id, email, name, password_hash, role) values ('user_keep', 'keep@umair.fx', 'Keep', 'x', 'viewer')`,
  );
  await sql(
    `insert into payment_orders (id, user_id, tier, amount_usdt, days, status, provider)
     values ('order_keep', 'user_keep', 'premium', 10, 30, 'paid', 'sandbox')`,
  );
  await sql(
    `insert into wallet_ledger (id, kind, amount_usdt, balance_after, note)
     values ('ledger_keep', 'credit', 10, 10, 'keep')`,
  );

  await sql(`insert into app_alerts (id, kind, title, detail, created_at) values ('alert_old', 'tp', 'old', 'old', now() - interval '10 days')`);
  await sql(`insert into app_alerts (id, kind, title, detail, created_at) values ('alert_new', 'tp', 'new', 'new', now())`);
  await sql(`insert into tracker_logs (id, event_type, message, created_at) values ('log_old', 'CHECK', 'old', now() - interval '5 days')`);
  await sql(`insert into tracker_logs (id, event_type, message, created_at) values ('log_new', 'CHECK', 'new', now())`);
  await sql(
    `insert into signal_events (id, signal_id, event_type, status, created_at)
     values ('event_old', 'KEEP_USDT-1h-LONG-1', 'TP1_HIT', 'TP1_HIT', now() - interval '10 days')`,
  );
  await sql(
    `insert into signal_events (id, signal_id, event_type, status, created_at)
     values ('event_new', 'KEEP_USDT-1h-LONG-1', 'TP1_HIT', 'TP1_HIT', now())`,
  );
  await sql(`insert into db_backups (id, created_at, day_key, payload) values ('backup_old', now() - interval '3 days', '2026-12-30', '{}'::jsonb)`);
  await sql(`insert into db_backups (id, created_at, day_key, payload) values ('backup_mid', now() - interval '2 days', '2026-12-31', '{}'::jsonb)`);
  await sql(`insert into db_backups (id, created_at, day_key, payload) values ('backup_new', now() - interval '1 day', '2027-01-01', '{}'::jsonb)`);
  await sql(`insert into app_settings (key, value) values ('scan_cache_1h', '{"blob":true}')`);
  await sql(`insert into app_settings (key, value) values ('default_leverage', '20')`);

  const first = await runOpsCleanupIfDue(true);
  assert(first.ran, "forced cleanup should run");
  assert(first.deleted.appAlerts === 1, `expected 1 old alert deleted, got ${first.deleted.appAlerts}`);
  assert(first.deleted.trackerLogs === 1, `expected 1 old tracker log deleted, got ${first.deleted.trackerLogs}`);
  assert(first.deleted.signalEvents === 1, `expected 1 old signal event deleted, got ${first.deleted.signalEvents}`);
  assert(first.deleted.dbBackups === 1, `expected 1 old backup deleted, got ${first.deleted.dbBackups}`);
  assert(first.deleted.scanCacheKeys === 1, `expected scan cache key deleted, got ${first.deleted.scanCacheKeys}`);

  const kept = await sql<{ n: string | number }>(
    `select
       (select count(*) from signals) as signals,
       (select count(*) from signal_history) as history,
       (select count(*) from users) as users,
       (select count(*) from payment_orders) as orders,
       (select count(*) from wallet_ledger) as ledger,
       (select count(*) from app_alerts) as alerts,
       (select count(*) from tracker_logs) as logs,
       (select count(*) from signal_events) as events,
       (select count(*) from db_backups) as backups,
       (select count(*) from app_settings where key = 'scan_cache_1h') as scan_cache,
       (select count(*) from app_settings where key = 'default_leverage') as leverage`,
  );
  const row = kept[0] as unknown as Record<string, string | number>;
  assert(Number(row.signals) === 1, "cleanup deleted trade signals");
  assert(Number(row.history) === 1, "cleanup deleted signal history");
  assert(Number(row.users) === 1, "cleanup deleted users");
  assert(Number(row.orders) === 1, "cleanup deleted payment orders");
  assert(Number(row.ledger) === 1, "cleanup deleted wallet ledger");
  assert(Number(row.alerts) === 1 && Number(row.logs) === 1 && Number(row.events) === 1, "cleanup removed fresh operational rows");
  assert(Number(row.backups) === 2, `cleanup should keep 2 backups, got ${row.backups}`);
  assert(Number(row.scan_cache) === 0, "stale scan cache key remained");
  assert(Number(row.leverage) === 1, "cleanup deleted a real setting");

  const second = await runOpsCleanupIfDue();
  assert(!second.ran, "cleanup should run only once per UTC day");

  console.log("test-ops-cleanup: ok", first.deleted);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
