alter table signals add column if not exists candle_time bigint;
alter table signals add column if not exists last_checked_at timestamptz;
alter table signals add column if not exists exit_price double precision;
alter table signals add column if not exists fee_pct double precision;

update signals
set candle_time = floor(extract(epoch from created_at))
where candle_time is null;

update signals
set exit_price = coalesce(close_price, hit_price)
where exit_price is null and (close_price is not null or hit_price is not null);

update signals
set last_checked_at = coalesce(closed_at, updated_at, created_at)
where last_checked_at is null;

update signals set fee_pct = 0.1 where fee_pct is null;

create unique index if not exists signals_symbol_tf_candle_uidx
  on signals (symbol, timeframe, candle_time)
  where candle_time is not null;
