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
  closed_at timestamptz
);

create index if not exists signals_created_at_idx on signals (created_at desc);
create index if not exists signals_status_idx on signals (status);
create index if not exists signals_day_key_idx on signals (day_key);
create index if not exists signals_symbol_tf_idx on signals (symbol, timeframe);
