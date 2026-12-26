alter table signals add column if not exists close_reason text;

update signals
set closed_at = coalesce(closed_at, updated_at)
where status in ('TIME_CLOSE', 'CLOSED_15M')
  and closed_at is null;
