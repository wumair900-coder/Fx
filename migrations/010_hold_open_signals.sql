drop index if exists signals_open_day_uidx;

create unique index if not exists signals_symbol_tf_candle_uidx
  on signals (symbol, timeframe, candle_time)
  where candle_time is not null;
