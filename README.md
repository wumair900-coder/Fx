# UMAIR_FX

Live MEXC Futures scanner and technical signal terminal.

## Features

- Detects active MEXC Futures contracts from the public REST API
- Labels every payload as Live, Cached, or Fallback
- Issues 20 to 25 of the strongest signals per rolling 24 hours, with at most one signal per coin in that window
- Sizes stops from signal-timeframe ATR (0.8–1.5× ATR, hard cap 5% of entry), places the stop beyond nearby support or resistance when that stays inside the cap, and issues new signals at no less than 20x when the pair allows it. If that leverage puts the stop at or beyond liquidation, the signal is rejected
- Publishes only higher-timeframe-aligned setups that clear the minimum confluence score, volume ratio, RSI, spread, and depth filters
- Interactive candlestick charts with 1m–1d timeframes, overlays, and price lines
- Live scanner, whale tracker, open-interest/funding board, market analyst, overview dashboard, and Market Intel (estimated liquidation heatmap, volume delta/CVD, and closed-candle market structure)
- Permanent TP1 / TP2 / TP3 / stop-loss result sections stored in Postgres
- Paid USDT subscriptions, owner wallet, and validated withdrawals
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

Set `PAYMENT_SANDBOX=1` to test checkout, wallet credit, and withdrawals without live provider keys.

## Disclaimer

Signals are automated technical analysis for informational purposes only and are not financial advice.
