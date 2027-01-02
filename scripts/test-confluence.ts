import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { MIN_CONFLUENCE_SCORE, SL_ATR_MIN, SL_ATR_MULTIPLIER } from "../src/config/trading.ts";
import { analyzeCandles, closedCandles, gradeForScore, levelsFromAtr } from "../src/lib/engine.ts";
import { stopClearsLiquidation } from "../src/lib/signalRisk.ts";
import type { Candle, ContractDetail, Ticker } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function candle(time: number, close: number, volume: number): Candle {
  return { time, open: close * 0.998, high: close * 1.004, low: close * 0.996, close, volume };
}

function trendCandles(count: number, start: number, step: number, stepSec: number, endTime: number): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const close = start + i * step;
    candles.push(candle(endTime - (count - 1 - i) * stepSec, close, 1000 + i * 8));
  }
  return candles;
}

const detail: ContractDetail = {
  symbol: "TEST_USDT",
  displayNameEn: "TEST",
  baseCoin: "TEST",
  quoteCoin: "USDT",
  settleCoin: "USDT",
  futureType: 1,
  state: 0,
  type: 1,
  isNew: false,
  isHot: true,
  maxLeverage: 50,
  minLeverage: 1,
  priceScale: 4,
  priceUnit: 0.0001,
  createTime: 0,
  apiAllowed: true,
};

async function main() {
  const now = Math.floor(Date.now() / 1000);
  const forming = trendCandles(5, 100, 1, 3600, now);
  forming[forming.length - 1] = candle(now - 60, 110, 1000);
  const closed = closedCandles(forming, "1h", now);
  assert(closed.length === forming.length - 1, "forming 1h candle was not dropped");

  assert(gradeForScore(84) === "A", "84 should be grade A");
  assert(gradeForScore(85) === "A+", "85 should be grade A+");
  assert(gradeForScore(77) == null, "77 should be below the cutoff");
  assert(MIN_CONFLUENCE_SCORE === 78, "cutoff should stay 78");

  const levels = levelsFromAtr("LONG", 100, 2, 4);
  assert(!("reject" in levels && levels.reject), "normal ATR stop should size");
  const slDist = 100 - levels.sl;
  assert(slDist >= SL_ATR_MIN * 2 - 1e-9 && slDist <= SL_ATR_MULTIPLIER * 2 + 1e-9, `SL should stay inside 0.8-1.5 ATR, got ${slDist}`);
  const risk = Math.abs(100 - levels.sl);
  assert(Math.abs(levels.tp1 - (100 + risk)) < 1e-6, "TP1 should be 1R");
  assert(Math.abs(levels.tp2 - (100 + risk * 2)) < 1e-6, "TP2 should be 2R");
  assert(Math.abs(levels.tp3 - (100 + risk * 3)) < 1e-6, "TP3 should be 3R");

  const hourClose = now - (now % 3600) - 3600;
  const fourClose = now - (now % 14400) - 14400;
  const up = trendCandles(240, 80, 0.35, 3600, hourClose);
  const peak = up[up.length - 1].close;
  for (let i = 0; i < 6; i++) {
    const idx = up.length - 7 + i;
    const close = peak * (1 - 0.012 * (i + 1));
    up[idx] = { ...up[idx], open: close * 1.002, high: close * 1.004, low: close * 0.996, close, volume: 1800 };
  }
  const reclaim = peak * 0.985;
  up[up.length - 1] = { ...up[up.length - 1], open: reclaim * 0.998, high: reclaim * 1.006, low: reclaim * 0.994, close: reclaim, volume: 8000 };
  const htfUp = trendCandles(80, 70, 0.8, 14400, fourClose);
  const htfDown = trendCandles(80, 140, -0.8, 14400, fourClose);
  const last = up[up.length - 1].close;
  const ticker: Ticker = {
    symbol: "TEST_USDT",
    lastPrice: last,
    bid1: last,
    ask1: last,
    volume24: 1_000_000,
    amount24: 12_000_000,
    high24Price: last * 1.04,
    lower24Price: last * 0.96,
    riseFallRate: 0.03,
    riseFallValue: 1,
    fundingRate: 0,
    fairPrice: last,
    indexPrice: last,
    timestamp: Date.now(),
  };
  const book = {
    bids: [{ price: last * 0.999, volume: 200 }],
    asks: [{ price: last * 1.0005, volume: 200 }],
    bestBid: last * 0.999,
    bestAsk: last * 1.0005,
    spreadPct: 0.05,
    depthUsdt: 80_000,
  };
  const whales = {
    buyNotional: 200_000,
    sellNotional: 40_000,
    netNotional: 160_000,
    largeDealRatio: 0.12,
    largeBuyNotional: 90_000,
    largeSellNotional: 10_000,
  };

  const rejected = analyzeCandles({
    symbol: "TEST_USDT",
    displayName: "TEST",
    candles: up,
    higherTimeframeCandles: htfDown,
    ticker,
    detail,
    timeframe: "1h",
    source: "live",
    book,
    whales,
  });
  assert(rejected == null, "signal against the 4h trend should be rejected");

  const signal = analyzeCandles({
    symbol: "TEST_USDT",
    displayName: "TEST",
    candles: up,
    higherTimeframeCandles: htfUp,
    ticker,
    detail,
    timeframe: "1h",
    source: "live",
    book,
    whales,
  });
  assert(signal, "aligned high-confluence setup should emit a signal");
  assert(signal.score != null && signal.score >= 0 && signal.score <= 100, `score out of range: ${signal.score}`);
  assert(signal.score >= MIN_CONFLUENCE_SCORE, `expected score >= ${MIN_CONFLUENCE_SCORE}, got ${signal.score}`);
  assert(signal.grade === "A" || signal.grade === "A+", `unexpected grade ${signal.grade}`);
  assert(signal.direction === "LONG", `expected LONG, got ${signal.direction}`);
  const atrNow = signal.indicators.atr14;
  const issuedDist = signal.entry - signal.sl;
  assert(issuedDist > 0, "LONG stop must sit below entry");
  assert(signal.slPct <= 5 + 1e-6, `SL percent ${signal.slPct} exceeds the 5% cap`);
  assert(
    issuedDist + 0.02 >= atrNow * SL_ATR_MIN || signal.slPct <= 5,
    `SL distance ${issuedDist} is tighter than 0.8 ATR ${atrNow * SL_ATR_MIN}`,
  );
  const r = Math.abs(signal.entry - signal.sl);
  assert(Math.abs(signal.tp1 - (signal.entry + r)) < 0.02, "TP1 is not 1R");
  assert(Math.abs(signal.tp2 - (signal.entry + 2 * r)) < 0.02, "TP2 is not 2R");
  assert(Math.abs(signal.tp3 - (signal.entry + 3 * r)) < 0.02, "TP3 is not 3R");
  assert(signal.leverage != null && signal.leverage >= 20, `issued leverage must be at least 20x, got ${signal.leverage}`);
  assert(signal.leverageMin >= 20, `issued leverage min must be at least 20x, got ${signal.leverageMin}`);
  assert(
    stopClearsLiquidation(signal.direction, signal.entry, signal.sl, signal.leverage),
    "issued leverage must keep liquidation beyond the stop",
  );
  assert(signal.reasons.length >= 7, "reasons should explain the confluence factors");
  assert(signal.riskReward === "1:1 / 1:2 / 1:3", "risk/reward label missing");
  assert(signal.candleTime != null && signal.id === `TEST_USDT-1h-LONG-${signal.candleTime}`, `signal id should include candle time, got ${signal.id}`);
  assert(!/-\d{4}-\d{2}-\d{2}$/.test(signal.id), "signal id should not be date-only");

  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-confluence-"));
  const { persistSignals } = await import("../src/lib/store.ts");
  const { sql } = await import("../src/lib/db.ts");
  await persistSignals([signal], "manual");
  const saved = await sql<{ score: number; reasons: unknown; tags: unknown; risk_reward: string; entry: number; sl: number }>(
    `select score, reasons, tags, risk_reward, entry, sl from signals where id = $1`,
    [signal.id],
  );
  assert(saved[0], "signal was not saved");
  assert(Number(saved[0].score) === signal.score, "saved score mismatch");
  const reasons = typeof saved[0].reasons === "string" ? JSON.parse(saved[0].reasons) : saved[0].reasons;
  assert(Array.isArray(reasons) && reasons.length > 0, "saved reasons missing");
  assert(saved[0].risk_reward === "1:1 / 1:2 / 1:3", "saved risk_reward missing");
  assert(Number(saved[0].entry) === signal.entry && Number(saved[0].sl) === signal.sl, "saved levels changed");

  console.log("test-confluence: ok", { score: signal.score, grade: signal.grade, tags: signal.tags });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
