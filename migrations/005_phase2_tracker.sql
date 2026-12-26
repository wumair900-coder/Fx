alter table signals add column if not exists last_checked_at timestamptz;
alter table signals add column if not exists liquidation_price double precision;
alter table signals add column if not exists sl_beyond_liquidation boolean;
alter table signals add column if not exists fee_pct double precision;

update signals set fee_pct = 0.1 where fee_pct is null;
update signals set last_checked_at = coalesce(last_checked_at, created_at) where last_checked_at is null;

create index if not exists signals_last_checked_idx on signals (last_checked_at);
create index if not exists signals_closed_at_idx on signals (closed_at);
