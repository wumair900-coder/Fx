import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

type Queryable = {
  query: <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec?: (text: string) => Promise<unknown>;
  transaction?: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  close?: () => Promise<void>;
};

const cache = globalThis as unknown as {
  dbPool?: pg.Pool;
  dbLocal?: Promise<Queryable>;
  schemaReady?: Promise<void>;
};

const BOOTSTRAP_SQL = `
create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now());
create table if not exists signals (
  id text primary key,
  symbol text not null,
  display_name text,
  direction text not null,
  timeframe text not null,
  entry double precision not null,
  entry_low double precision not null,
  entry_high double precision not null,
  tp1 double precision not null,
  tp2 double precision not null,
  tp3 double precision not null,
  sl double precision not null,
  tp1_pct double precision not null,
  tp2_pct double precision not null,
  tp3_pct double precision not null,
  sl_pct double precision not null,
  rr double precision not null,
  confidence integer not null,
  leverage_min integer not null,
  leverage_max integer not null,
  reasons jsonb not null,
  indicators jsonb,
  status text not null default 'ACTIVE',
  last_price double precision,
  source text,
  origin text not null default 'daily',
  day_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  closed_at timestamptz,
  price_scale integer not null default 4
);
create index if not exists signals_created_at_idx on signals (created_at desc);
create index if not exists signals_status_idx on signals (status);
create index if not exists signals_day_key_idx on signals (day_key);
create index if not exists signals_symbol_tf_idx on signals (symbol, timeframe);
alter table signals add column if not exists side text;
alter table signals add column if not exists entry_price double precision;
alter table signals add column if not exists current_price double precision;
alter table signals add column if not exists hit_price double precision;
alter table signals add column if not exists pnl_percent double precision;
alter table signals add column if not exists tp1_hit_at timestamptz;
alter table signals add column if not exists tp2_hit_at timestamptz;
alter table signals add column if not exists tp3_hit_at timestamptz;
alter table signals add column if not exists sl_hit_at timestamptz;
alter table signals add column if not exists grade text;
alter table signals add column if not exists confluence integer;
alter table signals add column if not exists tp double precision;
alter table signals add column if not exists leverage double precision;
alter table signals add column if not exists liquidation_price double precision;
alter table signals add column if not exists sl_beyond_liquidation boolean not null default false;
alter table signals add column if not exists close_price double precision;
alter table signals add column if not exists leveraged_pnl double precision;
alter table signals add column if not exists candle_time bigint;
alter table signals add column if not exists last_checked_at timestamptz;
alter table signals add column if not exists exit_price double precision;
alter table signals add column if not exists fee_pct double precision;
update signals
set closed_at = coalesce(closed_at, sl_hit_at, tp3_hit_at, updated_at)
where status in ('SL_HIT', 'TP3_HIT', 'TP_HIT', 'CLOSED', 'TIME_CLOSE', 'CLOSED_15M', 'SL Hit', 'TP3 Hit', 'Closed', '15m Time Close', 'Time Close')
  and closed_at is null;
alter table signals add column if not exists owner_user_id text;
alter table signals add column if not exists score integer;
alter table signals add column if not exists tags jsonb;
alter table signals add column if not exists risk_reward text;
alter table signals add column if not exists factor_breakdown jsonb;
alter table signals add column if not exists close_reason text;
drop index if exists signals_open_day_uidx;
create unique index if not exists signals_symbol_tf_candle_uidx
  on signals (symbol, timeframe, candle_time)
  where candle_time is not null;
create table if not exists users (
  id text primary key,
  email text not null unique,
  name text not null,
  password_hash text not null,
  role text not null default 'viewer',
  created_at timestamptz not null default now()
);
create table if not exists user_sessions (
  id text primary key,
  user_id text not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create table if not exists app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
create table if not exists signal_events (
  id text primary key,
  signal_id text not null,
  event_type text not null,
  status text not null,
  hit_price double precision,
  pnl_percent double precision,
  details jsonb,
  created_at timestamptz not null default now()
);
create table if not exists signal_history (
  id text primary key,
  symbol text not null,
  side text not null,
  timeframe text not null,
  entry_price double precision not null,
  entry_low double precision not null,
  entry_high double precision not null,
  sl double precision not null,
  tp1 double precision not null,
  tp2 double precision not null,
  tp3 double precision not null,
  leverage_min integer not null,
  leverage_max integer not null,
  confidence integer not null,
  rr double precision not null,
  status text not null,
  tp1_hit_at timestamptz,
  tp2_hit_at timestamptz,
  tp3_hit_at timestamptz,
  sl_hit_at timestamptz,
  hit_price double precision,
  pnl_percent double precision,
  current_price double precision,
  grade text,
  confluence integer,
  payload jsonb,
  created_at timestamptz not null,
  updated_at timestamptz not null default now()
);
alter table signal_history add column if not exists owner_user_id text;
create table if not exists tracker_logs (
  id text primary key,
  cycle_id text,
  signal_id text,
  event_type text not null,
  checked_price double precision,
  old_status text,
  new_status text,
  leveraged_pnl double precision,
  message text,
  details jsonb,
  created_at timestamptz not null default now()
);
create table if not exists db_backups (
  id text primary key,
  created_at timestamptz not null default now(),
  day_key text not null,
  path text,
  payload jsonb not null
);
create table if not exists trade_journal (
  id text primary key,
  user_id text not null,
  pair text not null,
  side text not null,
  entry_price double precision,
  exit_price double precision,
  tags jsonb not null default '[]'::jsonb,
  lessons text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists trade_journal_user_idx on trade_journal (user_id, created_at desc);
create table if not exists notification_prefs (
  user_id text primary key,
  new_long boolean not null default true,
  new_short boolean not null default true,
  tp_hit boolean not null default true,
  sl_hit boolean not null default true,
  whale boolean not null default true,
  high_volume boolean not null default false,
  breakout boolean not null default true,
  funding boolean not null default true,
  browser_push boolean not null default false,
  updated_at timestamptz not null default now()
);
create table if not exists app_alerts (
  id text primary key,
  kind text not null,
  title text not null,
  detail text not null,
  symbol text,
  payload jsonb,
  created_at timestamptz not null default now()
);
create index if not exists app_alerts_created_idx on app_alerts (created_at desc);
create index if not exists app_alerts_kind_idx on app_alerts (kind, created_at desc);
`;

function databaseUrl() {
  return process.env.DATABASE_URL?.trim() ?? "";
}

function publishedHost() {
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
}

function buildingNow() {
  return process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
}

function localDataDir(): string | undefined {
  const override = process.env.UMAIR_FX_PGLITE_DIR?.trim();
  if (override) return override;
  if (process.env.VERCEL) return "/tmp/.pglite";
  if (process.env.NODE_ENV === "production") return undefined;
  return ".pglite";
}

function pgQueryable(pool: pg.Pool): Queryable {
  return {
    query: async <T>(text: string, params?: unknown[]) => {
      const result = await pool.query(text, params);
      return { rows: result.rows as T[] };
    },
    exec: async (text) => {
      await pool.query(text);
    },
  };
}

type DbMeter = { queries: number; bytes: number };

const meterState = globalThis as unknown as { umairFxDbMeter?: DbMeter };

export function resetDbMeter() {
  meterState.umairFxDbMeter = { queries: 0, bytes: 0 };
}

export function readDbMeter(): DbMeter {
  return meterState.umairFxDbMeter ?? { queries: 0, bytes: 0 };
}

function noteDbRead(rows: unknown) {
  if (process.env.UMAIR_FX_DB_METER !== "1") return;
  const meter = meterState.umairFxDbMeter ?? { queries: 0, bytes: 0 };
  meter.queries += 1;
  meter.bytes += Buffer.byteLength(JSON.stringify(rows ?? []), "utf8");
  meterState.umairFxDbMeter = meter;
}

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const db = await readyDb();
  const rows = (await db.query<T>(text, params)).rows;
  noteDbRead(rows);
  return rows;
}

async function readyDb(): Promise<Queryable> {
  const url = databaseUrl();
  if (url !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: url, max: 5 });
    const db = pgQueryable(cache.dbPool);
    cache.schemaReady ??= applyMigrations(db).catch((error: unknown) => {
      cache.schemaReady = undefined;
      throw error;
    });
    await cache.schemaReady;
    return db;
  }
  if (publishedHost() && !buildingNow()) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return cache.dbLocal;
}

async function migrationFiles() {
  return (await readdir("migrations").catch(() => [])).filter((f) => f.endsWith(".sql")).sort();
}

async function applyMigrations(db: Queryable) {
  if (db.exec) await db.exec(BOOTSTRAP_SQL);
  else await db.query(BOOTSTRAP_SQL);
  const done = new Set(
    (await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name),
  );
  const files = await migrationFiles();
  for (const file of files.filter((name) => !done.has(name))) {
    const migration = await readFile(`migrations/${file}`, "utf8");
    const run = async (tx: Queryable) => {
      if (tx.exec) await tx.exec(migration);
      else await tx.query(migration);
      await tx.query("insert into schema_migrations (name) values ($1)", [file]);
    };
    if (db.transaction) await db.transaction(run);
    else await run(db);
  }
}

async function openPglite(dataDir?: string): Promise<Queryable> {
  const { PGlite } = await import("@electric-sql/pglite");
  const db = new PGlite(dataDir) as unknown as Queryable;
  try {
    await applyMigrations(db);
    return db;
  } catch (error) {
    await db.close?.().catch(() => undefined);
    throw error;
  }
}

async function startLocal(): Promise<Queryable> {
  const preferred = localDataDir();
  try {
    return await openPglite(preferred);
  } catch (error) {
    if (!preferred) throw error;
    return openPglite(undefined);
  }
}
