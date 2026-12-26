alter table signals add column if not exists score integer;
alter table signals add column if not exists tags jsonb;
alter table signals add column if not exists risk_reward text;
alter table signals add column if not exists factor_breakdown jsonb;

update signals
set score = coalesce(score, confluence, confidence)
where score is null;
