-- Phase 1: durable signal identity, immutable levels, paper-trade tables, backups.

alter table signals add column if not exists candle_time timestamptz;
alter table signals add column if not exists leverage integer;
alter table signals add column if not exists exit_price double precision;
alter table signals add column if not exists pnl_pct double precision;
alter table signals add column if not exists hit_tp1_at timestamptz;
alter table signals add column if not exists hit_tp2_at timestamptz;
alter table signals add column if not exists hit_tp3_at timestamptz;
alter table signals add column if not exists hit_sl_at timestamptz;

update signals set side = direction where side is null;
update signals set leverage = 20 where leverage is null;
update signals set pnl_pct = pnl_percent where pnl_pct is null and pnl_percent is not null;
update signals set exit_price = hit_price where exit_price is null and hit_price is not null;
update signals set hit_tp1_at = tp1_hit_at where hit_tp1_at is null and tp1_hit_at is not null;
update signals set hit_tp2_at = tp2_hit_at where hit_tp2_at is null and tp2_hit_at is not null;
update signals set hit_tp3_at = tp3_hit_at where hit_tp3_at is null and tp3_hit_at is not null;
update signals set hit_sl_at = sl_hit_at where hit_sl_at is null and sl_hit_at is not null;
update signals set candle_time = created_at where candle_time is null;

-- Keep the earliest row when a backfill would collide on the new unique key.
delete from signals a
using signals b
where a.symbol = b.symbol
  and a.timeframe = b.timeframe
  and a.candle_time = b.candle_time
  and a.created_at > b.created_at;

alter table signals alter column candle_time set not null;
alter table signals alter column leverage set default 20;
alter table signals alter column leverage set not null;

create unique index if not exists signals_symbol_tf_candle_uidx
  on signals (symbol, timeframe, candle_time);

create or replace function signals_prevent_level_mutation()
returns trigger
language plpgsql
as $$
begin
  if new.entry is distinct from old.entry
     or new.tp1 is distinct from old.tp1
     or new.tp2 is distinct from old.tp2
     or new.tp3 is distinct from old.tp3
     or new.sl is distinct from old.sl
     or new.candle_time is distinct from old.candle_time then
    raise exception 'signal levels are immutable: entry, tp1, tp2, tp3, sl, and candle_time cannot be changed';
  end if;
  if new.entry_price is distinct from old.entry_price and old.entry_price is not null then
    raise exception 'signal levels are immutable: entry_price cannot be changed';
  end if;
  return new;
end;
$$;

drop trigger if exists signals_immutable_levels_trg on signals;
create trigger signals_immutable_levels_trg
before update on signals
for each row
execute function signals_prevent_level_mutation();

create table if not exists trades (
  id text primary key,
  signal_id text not null references signals(id),
  symbol text not null,
  side text not null,
  entry_price double precision not null,
  exit_price double precision,
  leverage integer not null default 20,
  fee_pct double precision not null default 0.1,
  gross_pnl_pct double precision,
  net_pnl_pct double precision,
  liquidation_price double precision,
  sl_beyond_liquidation boolean,
  status text not null default 'OPEN',
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists trades_signal_idx on trades (signal_id);
create index if not exists trades_status_idx on trades (status);

create table if not exists whale_events (
  id text primary key,
  symbol text not null,
  side text not null,
  price double precision not null,
  volume double precision not null,
  contract_size double precision,
  notional_usd double precision not null,
  trade_count integer,
  window_ms integer,
  event_time timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists whale_events_symbol_time_idx on whale_events (symbol, event_time desc);

create table if not exists price_snapshots (
  id text primary key,
  symbol text not null,
  last_price double precision,
  mark_price double precision,
  fair_price double precision,
  source text,
  captured_at timestamptz not null default now()
);
create index if not exists price_snapshots_symbol_time_idx on price_snapshots (symbol, captured_at desc);

create table if not exists db_backups (
  id text primary key,
  created_at timestamptz not null default now(),
  payload jsonb not null
);
create index if not exists db_backups_created_idx on db_backups (created_at desc);
