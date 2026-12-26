import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

type Queryable = {
  query: <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }>;
  exec?: (text: string) => Promise<unknown>;
  transaction?: <T>(fn: (tx: Queryable) => Promise<T>) => Promise<T>;
  close?: () => Promise<void>;
};

const cache = globalThis as unknown as { dbPool?: pg.Pool; dbLocal?: Promise<Queryable> };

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
  status text not null default 'Active',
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
  if (process.env.VERCEL) return "/tmp/.pglite";
  if (process.env.NODE_ENV === "production") return undefined;
  return ".pglite";
}

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const url = databaseUrl();
  if (url !== "") {
    cache.dbPool ??= new pg.Pool({ connectionString: url, max: 5 });
    return (await cache.dbPool.query(text, params)).rows as T[];
  }
  if (publishedHost() && !buildingNow()) {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= startLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return (await (await cache.dbLocal).query<T>(text, params)).rows;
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
