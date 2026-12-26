import { readdir, readFile } from "node:fs/promises";
import pg from "pg";
import { tradingConfig } from "../config/trading";

export type Queryable = {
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
`;

export class DatabaseConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConfigError";
  }
}

function databaseUrl() {
  return process.env.DATABASE_URL?.trim() ?? "";
}

function buildingNow() {
  return process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
}

function testMode() {
  return process.env.NODE_ENV === "test" || process.env.FX_TEST_DB === "1" || process.env.FX_TEST_DB === "pglite";
}

function productionRuntime() {
  if (buildingNow() || testMode()) return false;
  return process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
}

function localDataDir(): string | undefined {
  if (testMode()) return undefined;
  if (process.env.NODE_ENV === "production") return undefined;
  return ".pglite";
}

export function postgresPoolConfig(connectionString: string): pg.PoolConfig {
  const needsSsl =
    /supabase\.(co|com)|pooler\.supabase\.com|sslmode=require/i.test(connectionString) ||
    process.env.PGSSLMODE === "require" ||
    process.env.DATABASE_SSL === "1";
  return {
    connectionString,
    max: 5,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  };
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

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isTransientDbError(error: unknown) {
  const code = typeof error === "object" && error && "code" in error ? String((error as { code?: string }).code ?? "") : "";
  const message = error instanceof Error ? error.message : String(error);
  if (["40001", "40P01", "57P01", "08000", "08003", "08006", "08001", "53300"].includes(code)) return true;
  return /timeout|ECONNRESET|ECONNREFUSED|connection terminated|too many connections|Client has encountered a connection error/i.test(
    message,
  );
}

export async function withDbRetry<T>(fn: () => Promise<T>, retries = tradingConfig.dbSaveMaxRetries): Promise<T> {
  let lastError: unknown;
  const attempts = Math.max(1, retries);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isTransientDbError(error)) throw error;
      await sleep(40 * 2 ** (attempt - 1));
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Database retry failed");
}

export async function sql<T = Record<string, unknown>>(text: string, params: unknown[] = []): Promise<T[]> {
  const db = await readyDb();
  return (await db.query<T>(text, params)).rows;
}

export async function execSql(text: string) {
  const db = await readyDb();
  if (db.exec) await db.exec(text);
  else await db.query(text);
}

async function readyDb(): Promise<Queryable> {
  const url = databaseUrl();
  if (url !== "") {
    cache.dbPool ??= new pg.Pool(postgresPoolConfig(url));
    const db = pgQueryable(cache.dbPool);
    cache.schemaReady ??= applyMigrations(db).catch((error: unknown) => {
      cache.schemaReady = undefined;
      throw error;
    });
    await cache.schemaReady;
    return db;
  }
  if (productionRuntime()) {
    throw new DatabaseConfigError(
      "DATABASE_URL is not set. Production requires a persistent Supabase/Postgres database and will not fall back to temporary local storage.",
    );
  }
  if (buildingNow()) {
    throw new DatabaseConfigError("DATABASE_URL is not set during build; database access is skipped until runtime.");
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

export async function applyMigrations(db: Queryable) {
  if (db.exec) await db.exec(BOOTSTRAP_SQL);
  else await db.query(BOOTSTRAP_SQL);
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).rows.map((r) => r.name));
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

export async function closeDb() {
  const pool = cache.dbPool;
  cache.dbPool = undefined;
  cache.schemaReady = undefined;
  const local = cache.dbLocal;
  cache.dbLocal = undefined;
  if (pool) await pool.end().catch(() => undefined);
  if (local) {
    const db = await local.catch(() => undefined);
    await db?.close?.().catch(() => undefined);
  }
}

export async function resetDbForTests() {
  if (!testMode()) {
    throw new Error("resetDbForTests is only available in test mode");
  }
  await closeDb();
}
