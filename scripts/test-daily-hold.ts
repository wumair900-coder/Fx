import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { MarketSnapshot } from "../src/lib/market.ts";
import type { Signal } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fakeSignal(overrides: Partial<Signal> & Pick<Signal, "id" | "symbol" | "sl">): Signal {
  const entry = overrides.entry ?? 100;
  const tp = overrides.tp1 ?? 110;
  return {
    displayName: overrides.symbol,
    direction: "LONG",
    timeframe: "15m",
    entry,
    entryLow: entry,
    entryHigh: entry,
    tp1: tp,
    tp2: overrides.tp2 ?? tp + 1,
    tp3: overrides.tp3 ?? tp + 2,
    tp1Pct: 10,
    tp2Pct: 11,
    tp3Pct: 12,
    slPct: 10,
    rr: 2,
    confidence: 80,
    leverage: 20,
    leverageMin: 20,
    leverageMax: 20,
    reasons: ["test"],
    indicators: {
      ema9: 0,
      ema21: 0,
      ema50: 0,
      rsi14: 0,
      macd: 0,
      macdSignal: 0,
      macdHist: 0,
      atr14: 0,
      volumeRatio: 0,
    },
    lastPrice: entry,
    currentPrice: entry,
    fundingRate: 0,
    change24h: 0,
    priceScale: 2,
    timestamp: new Date().toISOString(),
    candleTime: overrides.candleTime ?? Math.floor(Date.now() / 1000),
    source: "live",
    status: "ACTIVE",
    ...overrides,
  };
}

async function main() {
  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-hold-"));

  const { persistSignals, enrichDailySignals, listOpenDailySignals } = await import("../src/lib/store.ts");
  const { sql } = await import("../src/lib/db.ts");
  const { analyzeSymbol } = await import("../src/lib/market.ts");
  const { runMonitorCycle, setPriceFeed } = await import("../src/lib/tracker.ts");

  const firstCandle = 1_798_352_100;
  const laterCandle = firstCandle + 15 * 60;
  const legacyClosed = fakeSignal({
    id: "INJ_USDT-15m-LONG-2026-12-27",
    symbol: "INJ_USDT",
    sl: 90,
    candleTime: firstCandle - 3600,
  });
  await persistSignals([legacyClosed], "daily");
  await sql(
    `update signals set status = 'TIME_CLOSE', close_reason = '15m scalping time close', closed_at = now() where id = $1`,
    [legacyClosed.id],
  );

  const activeInj = fakeSignal({
    id: "INJ_USDT-15m-LONG-2026-12-27-active",
    symbol: "INJ_USDT",
    sl: 90,
    candleTime: firstCandle,
  });
  const activeUni = fakeSignal({
    id: "UNI_USDT-15m-LONG-2026-12-27",
    symbol: "UNI_USDT",
    sl: 90,
    candleTime: firstCandle,
  });
  await persistSignals([activeInj, activeUni], "daily");

  const heldEmptyScan = await enrichDailySignals([], "15m");
  assert(heldEmptyScan.length === 2, `empty rescan should still hold 2 ACTIVE signals, got ${heldEmptyScan.length}`);
  assert(heldEmptyScan.every((signal) => signal.status === "ACTIVE" || signal.status === "OPEN"), "held daily signals must stay open");
  assert(heldEmptyScan.some((signal) => signal.symbol === "INJ_USDT") && heldEmptyScan.some((signal) => signal.symbol === "UNI_USDT"), "ACTIVE INJ/UNI missing after empty scan");
  assert(!heldEmptyScan.some((signal) => signal.status === "TIME_CLOSE"), "TIME_CLOSE rows leaked onto the daily Signals list");

  const staleScan = await enrichDailySignals(
    [
      fakeSignal({
        id: "INJ_USDT-15m-LONG-2026-12-27",
        symbol: "INJ_USDT",
        sl: 90,
        candleTime: firstCandle - 3600,
      }),
    ],
    "15m",
  );
  assert(staleScan.length === 2, "legacy TIME_CLOSE scan overlay hid saved ACTIVE signals");
  assert(staleScan.every((signal) => signal.status !== "TIME_CLOSE"), "daily hold returned a TIME_CLOSE signal");

  const later = fakeSignal({
    id: "INJ_USDT-15m-LONG-2026-12-27",
    symbol: "INJ_USDT",
    sl: 91,
    tp1: 111,
    candleTime: laterCandle,
    entry: 101,
  });
  await persistSignals([later], "daily");
  const laterRows = await sql<{ id: string; candle_time: number; entry: number; status: string }>(
    "select id, candle_time, entry, status from signals where symbol = $1 and timeframe = '15m' order by candle_time",
    ["INJ_USDT"],
  );
  assert(laterRows.length === 3, `later candle on the same day was blocked, count=${laterRows.length}`);
  assert(laterRows.some((row) => Number(row.candle_time) === laterCandle && Number(row.entry) === 101), "later candle signal was not saved");
  const verified = await sql<{ entry: number; tp1: number; tp2: number; tp3: number; sl: number; created_at: string | Date }>(
    "select entry, tp1, tp2, tp3, sl, created_at from signals where candle_time = $1 and symbol = $2",
    [laterCandle, "INJ_USDT"],
  );
  assert(Number(verified[0]?.entry) === 101 && Number(verified[0]?.sl) === 91 && Number(verified[0]?.tp1) === 111, "saved later-candle levels were not immutable");
  assert(verified[0]?.created_at, "created_at missing after verified save");

  await persistSignals(
    [
      fakeSignal({
        id: "INJ_USDT-15m-LONG-duplicate-later",
        symbol: "INJ_USDT",
        sl: 80,
        candleTime: laterCandle,
        entry: 120,
      }),
    ],
    "daily",
  );
  const afterDup = await sql<{ n: number; entry: number }>(
    "select count(*)::int as n, min(entry) as entry from signals where symbol = $1 and timeframe = '15m' and candle_time = $2",
    ["INJ_USDT", laterCandle],
  );
  assert(Number(afterDup[0]?.n) === 1, "same symbol+timeframe+candle was not blocked");
  assert(Number(afterDup[0]?.entry) === 101, "duplicate save overwrote locked entry");

  const openedAt = new Date(Date.now() - 16 * 60_000);
  await sql(`update signals set created_at = $2, last_checked_at = $2 where id = $1`, [activeUni.id, openedAt.toISOString()]);
  setPriceFeed({
    async getQuotes() {
      return new Map([
        ["UNI_USDT", { lastPrice: 100.4, markPrice: 100.4 }],
        ["INJ_USDT", { lastPrice: 100.4, markPrice: 100.4 }],
      ]);
    },
    async getCandles() {
      return [{ time: Math.floor(openedAt.getTime() / 1000), high: 100.6, low: 99.4, close: 100.4 }];
    },
  });
  await runMonitorCycle();
  const stillOpen = await listOpenDailySignals("15m");
  assert(stillOpen.some((signal) => signal.id === activeUni.id && (signal.status === "ACTIVE" || signal.status === "OPEN")), "15m-old ACTIVE signal was time-closed");

  const skipped = await analyzeSymbol("MISSING_USDT", "15m", {
    details: [],
    tickers: [],
    listings: [],
    overview: {
      pairsDetected: 0,
      usdtPerpetuals: 0,
      bullish: 0,
      bearish: 0,
      unchanged: 0,
      bullishRatio: 0,
      topGainer: null,
      topLoser: null,
      lastUpdated: new Date().toISOString(),
    },
    meta: { source: "live", fetchedAt: new Date().toISOString(), stale: false, error: null, live: true },
  } satisfies MarketSnapshot);
  assert(skipped.signal == null, "missing pair should be skipped instead of aborting the scan");

  console.log("test-daily-hold: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
