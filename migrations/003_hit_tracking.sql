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

update signals set side = direction where side is null;
update signals set entry_price = entry where entry_price is null;
update signals set current_price = coalesce(last_price, entry) where current_price is null;
update signals set status = 'ACTIVE' where status in ('Active', 'active');
update signals set status = 'TP1_HIT' where status in ('TP1 Hit', 'TP1_HIT');
update signals set status = 'TP2_HIT' where status in ('TP2 Hit', 'TP2_HIT');
update signals set status = 'TP3_HIT' where status in ('TP3 Hit', 'TP3_HIT');
update signals set status = 'SL_HIT' where status in ('SL Hit', 'SL_HIT');
update signals set status = 'CLOSED' where status in ('Closed', 'closed');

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

create index if not exists signal_events_signal_idx on signal_events (signal_id, created_at desc);
create index if not exists signal_events_created_idx on signal_events (created_at desc);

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

create index if not exists signal_history_created_idx on signal_history (created_at desc);
create index if not exists signal_history_status_idx on signal_history (status);
