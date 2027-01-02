alter table signals add column if not exists final_result text;
alter table signal_history add column if not exists final_result text;

update signals
set final_result = case
  when tp3_hit_at is not null or status in ('TP3_HIT', 'TP_HIT', 'TP3 Hit', 'TP Hit') then 'TP3'
  when tp2_hit_at is not null or status in ('TP2_HIT', 'TP2 Hit') then 'TP2'
  when tp1_hit_at is not null or status in ('TP1_HIT', 'TP1 Hit') then 'TP1'
  when (sl_hit_at is not null or status in ('SL_HIT', 'SL Hit'))
    and tp1_hit_at is null and tp2_hit_at is null and tp3_hit_at is null then 'SL'
  when status in ('CANCELLED', 'Cancelled', 'Canceled') then 'CANCELLED'
  when status in ('TIME_CLOSE', 'CLOSED_15M', 'CLOSED', 'Closed', '15m Time Close', 'Time Close') then 'TIME_CLOSE'
  else 'OPEN'
end
where final_result is null;

update signal_history
set final_result = case
  when tp3_hit_at is not null or status in ('TP3_HIT', 'TP_HIT', 'TP3 Hit', 'TP Hit') then 'TP3'
  when tp2_hit_at is not null or status in ('TP2_HIT', 'TP2 Hit') then 'TP2'
  when tp1_hit_at is not null or status in ('TP1_HIT', 'TP1 Hit') then 'TP1'
  when (sl_hit_at is not null or status in ('SL_HIT', 'SL Hit'))
    and tp1_hit_at is null and tp2_hit_at is null and tp3_hit_at is null then 'SL'
  when status in ('CANCELLED', 'Cancelled', 'Canceled') then 'CANCELLED'
  when status in ('TIME_CLOSE', 'CLOSED_15M', 'CLOSED', 'Closed', '15m Time Close', 'Time Close') then 'TIME_CLOSE'
  else 'OPEN'
end
where final_result is null;

create index if not exists signals_symbol_created_idx on signals (symbol, created_at desc);
create index if not exists signals_final_result_idx on signals (final_result, created_at desc);
create index if not exists signal_history_final_result_idx on signal_history (final_result, created_at desc);

create table if not exists payment_orders (
  id text primary key,
  user_id text not null,
  tier text not null,
  amount_usdt double precision not null,
  days integer not null,
  status text not null default 'pending',
  provider text not null,
  provider_invoice_id text,
  provider_payment_id text,
  checkout_url text,
  credited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payment_orders_user_idx on payment_orders (user_id, created_at desc);
create unique index if not exists payment_orders_provider_payment_uidx
  on payment_orders (provider_payment_id)
  where provider_payment_id is not null;

create table if not exists payment_webhook_events (
  id text primary key,
  provider text not null,
  event_key text not null unique,
  payload jsonb not null,
  processed_at timestamptz not null default now()
);

create table if not exists wallet_ledger (
  id text primary key,
  kind text not null,
  amount_usdt double precision not null,
  balance_after double precision not null,
  ref_type text,
  ref_id text,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists wallet_ledger_created_idx on wallet_ledger (created_at desc);
create unique index if not exists wallet_ledger_ref_uidx
  on wallet_ledger (ref_type, ref_id)
  where ref_type is not null and ref_id is not null;

create table if not exists withdrawals (
  id text primary key,
  amount_usdt double precision not null,
  network text not null,
  address text not null,
  status text not null,
  tx_id text,
  provider_payout_id text,
  error text,
  requested_by text not null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists withdrawals_created_idx on withdrawals (created_at desc);

create table if not exists withdrawal_attempts (
  id text primary key,
  actor_id text not null,
  created_at timestamptz not null default now()
);
create index if not exists withdrawal_attempts_actor_idx on withdrawal_attempts (actor_id, created_at desc);
