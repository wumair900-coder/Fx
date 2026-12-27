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
