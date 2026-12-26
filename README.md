# UMAIR_FX

Live MEXC Futures scanner and technical signal terminal.

## Features

- Detects active MEXC Futures contracts from the public REST API
- Labels every payload as Live, Cached, or Fallback
- Ranks a daily top 10 long/short signals with entry, TP1/TP2/TP3, SL, and R:R
- Interactive candlestick charts with timeframe switching and price lines
- Listings search, signal history, and a position-size calculator

## Local development

```bash
npm install
npm run dev
```

Set `DATABASE_URL` to a Supabase/Postgres connection string before running in production. Local development and `npm test` can use in-process PGlite when `DATABASE_URL` is unset. Production never falls back to temporary `/tmp` storage.

```bash
npm run migrate
npm test
```

## Disclaimer

Signals are automated technical analysis for informational purposes only and are not financial advice.
