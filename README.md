# UMAIR_FX

Live MEXC Futures scanner and technical signal terminal.

## Features

- Detects active MEXC Futures contracts from the public REST API
- Labels every payload as Live, Cached, or Fallback
- Ranks a daily top 10 long/short signals with entry, TP1/TP2/TP3, SL, and R:R
- Interactive candlestick charts with 1m–1d timeframes, overlays, and price lines
- Live scanner, whale tracker, open-interest/funding board, market analyst, overview dashboard, and Market Intel (estimated liquidation heatmap, volume delta/CVD, and closed-candle market structure)
- Listings search, signal history, and a position-size calculator
- Exchange prints are labeled separately from inferred or estimated metrics
- 20x leverage and risk suite, persisted guardrails, and a trading journal
- Database-backed performance tracker, complete trade history, and alert center with optional Telegram delivery
- 24-hour community stories, live chat rooms, Free/Premium/VIP membership, and an owner/admin panel

## Local development

```bash
npm install
npm run dev
```

The app uses PGlite locally when `DATABASE_URL` is unset. Published hosts use Postgres.

## Disclaimer

Signals are automated technical analysis for informational purposes only and are not financial advice.
