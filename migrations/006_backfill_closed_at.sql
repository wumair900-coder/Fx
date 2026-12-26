update signals
set closed_at = coalesce(closed_at, sl_hit_at, tp3_hit_at, updated_at)
where status in ('SL_HIT', 'TP3_HIT', 'TP_HIT', 'CLOSED', 'SL Hit', 'TP3 Hit', 'Closed')
  and closed_at is null;
