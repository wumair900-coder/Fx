alter table signals add column if not exists tp double precision;
alter table signals add column if not exists leverage double precision;
alter table signals add column if not exists liquidation_price double precision;
alter table signals add column if not exists sl_beyond_liquidation boolean not null default false;
alter table signals add column if not exists close_price double precision;
alter table signals add column if not exists leveraged_pnl double precision;

update signals set tp = tp1 where tp is null;
update signals set leverage = 20 where leverage is null;
update signals set liquidation_price = case
  when direction = 'LONG' then coalesce(entry_price, entry) * (1 - (1 / coalesce(leverage, 20)) + 0.005)
  else coalesce(entry_price, entry) * (1 + (1 / coalesce(leverage, 20)) - 0.005)
end
where liquidation_price is null;
update signals set sl_beyond_liquidation = case
  when direction = 'LONG' then sl <= liquidation_price
  else sl >= liquidation_price
end
where liquidation_price is not null;
update signals set close_price = hit_price where close_price is null and hit_price is not null;
update signals set leveraged_pnl = coalesce(pnl_percent, 0) * coalesce(leverage, 20)
where leveraged_pnl is null and pnl_percent is not null;

update signals set status = 'CLOSED'
where id in (
  select id from (
    select id, row_number() over (
      partition by symbol, direction, timeframe, day_key
      order by created_at asc
    ) as rn
    from signals
    where status in ('ACTIVE', 'OPEN', 'TP1_HIT', 'TP2_HIT', 'Active', 'TP1 Hit', 'TP2 Hit')
  ) ranked
  where rn > 1
);

create unique index if not exists signals_open_day_uidx
  on signals (symbol, direction, timeframe, day_key)
  where status in ('ACTIVE', 'OPEN', 'TP1_HIT', 'TP2_HIT');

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
create index if not exists tracker_logs_created_idx on tracker_logs (created_at desc);
create index if not exists tracker_logs_signal_idx on tracker_logs (signal_id, created_at desc);

create table if not exists db_backups (
  id text primary key,
  created_at timestamptz not null default now(),
  day_key text not null,
  path text,
  payload jsonb not null
);
create index if not exists db_backups_created_idx on db_backups (created_at desc);

alter table signal_history add column if not exists leverage double precision;
alter table signal_history add column if not exists liquidation_price double precision;
alter table signal_history add column if not exists sl_beyond_liquidation boolean;
alter table signal_history add column if not exists close_price double precision;
alter table signal_history add column if not exists closed_at timestamptz;
alter table signal_history add column if not exists leveraged_pnl double precision;
