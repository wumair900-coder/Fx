import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tradingConfig } from "@/config/trading";
import { closeDb, resetDbForTests, sql } from "@/lib/db";
import { evaluateHits } from "@/lib/hits";
import { estimateLiquidationPrice, leveragedPnlPct, slBeyondLiquidation } from "@/lib/risk";
import { checkHits, persistSignal, summarizeFromDb } from "@/lib/store";
import type { Signal } from "@/lib/types";

const CREATED = "2026-12-26T12:00:30.000Z";
const CREATED_UNIX = Math.floor(new Date(CREATED).getTime() / 1000);
const CREATION_MINUTE = CREATED_UNIX - (CREATED_UNIX % 60);

function fakeSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: "BTC_USDT-1h-LONG-1700000100",
    symbol: "BTC_USDT",
    displayName: "BTC_USDT PERPETUAL",
    direction: "LONG",
    timeframe: "1h",
    candleTime: 1_700_000_100,
    entry: 100,
    entryLow: 99.5,
    entryHigh: 100.5,
    tp1: 104,
    tp2: 108,
    tp3: 112,
    sl: 95,
    tp1Pct: 4,
    tp2Pct: 8,
    tp3Pct: 12,
    slPct: 5,
    rr: 1.6,
    confidence: 80,
    leverageMin: 2,
    leverageMax: 4,
    reasons: ["test"],
    indicators: {
      ema9: 1,
      ema21: 1,
      ema50: 1,
      rsi14: 50,
      macd: 0,
      macdSignal: 0,
      macdHist: 0,
      atr14: 1,
      volumeRatio: 1,
    },
    lastPrice: 100,
    currentPrice: 100,
    fundingRate: 0,
    change24h: 0,
    priceScale: 2,
    timestamp: CREATED,
    source: "live",
    status: "ACTIVE",
    pnlPercent: 0,
    ...overrides,
  };
}

describe("Phase 2 tracking, leverage, and counters", () => {
  beforeEach(async () => {
    process.env.FX_TEST_DB = "1";
    await resetDbForTests();
  });

  afterEach(async () => {
    await closeDb();
  });

  it("marks TP hit with exact 20x leveraged profit minus fee and closes tracking", async () => {
    const saved = await persistSignal(fakeSignal(), "manual");
    await sql(`update signals set created_at = $2::timestamptz, last_checked_at = $2::timestamptz where id = $1`, [saved.id, CREATED]);

    const result = await checkHits({
      feed: {
        getTickers: async () => ({ data: [{ symbol: "BTC_USDT", lastPrice: 104.2, fairPrice: 104.1 }] }),
        getMinuteKlines: async () => [{ time: CREATION_MINUTE, high: 104.2, low: 99.8, close: 104.0 }],
      },
    });
    expect(result.updated).toBe(1);

    const rows = await sql<{ status: string; pnl_pct: number; closed_at: string | null; exit_price: number }>(
      `select status, pnl_pct, closed_at, exit_price from signals where id = $1`,
      [saved.id],
    );
    expect(rows[0].status).toBe("TP1_HIT");
    expect(rows[0].closed_at).toBeTruthy();
    expect(Number(rows[0].exit_price)).toBe(104);
    expect(Number(rows[0].pnl_pct)).toBe(leveragedPnlPct("LONG", 100, 104, 20, 0.1));
    expect(Number(rows[0].pnl_pct)).toBe(79.9);

    const second = await checkHits({
      feed: {
        getTickers: async () => ({ data: [{ symbol: "BTC_USDT", lastPrice: 90 }] }),
        getMinuteKlines: async () => [{ time: CREATION_MINUTE + 60, high: 90, low: 89, close: 89.5 }],
      },
    });
    expect(second.checked).toBe(0);
  });

  it("marks LONG and SHORT stop losses", () => {
    const longSl = evaluateHits({
      direction: "LONG",
      entry: 100,
      sl: 95,
      tp1: 104,
      tp2: 108,
      tp3: 112,
      createdAt: CREATED,
      candles: [{ time: CREATION_MINUTE + 60, high: 100.2, low: 94.9, close: 95.1 }],
      lastPrice: 95.1,
    });
    expect(longSl.status).toBe("SL_HIT");
    expect(longSl.closed).toBe(true);
    expect(longSl.pnlPercent).toBe(leveragedPnlPct("LONG", 100, 95, 20, 0.1));

    const shortSl = evaluateHits({
      direction: "SHORT",
      entry: 100,
      sl: 105,
      tp1: 96,
      tp2: 92,
      tp3: 88,
      createdAt: CREATED,
      candles: [{ time: CREATION_MINUTE + 60, high: 105.2, low: 99.8, close: 105.1 }],
      lastPrice: 105.1,
    });
    expect(shortSl.status).toBe("SL_HIT");
    expect(shortSl.pnlPercent).toBe(leveragedPnlPct("SHORT", 100, 105, 20, 0.1));
  });

  it("counts a same-candle TP and SL touch as SL", () => {
    const result = evaluateHits({
      direction: "LONG",
      entry: 100,
      sl: 95,
      tp1: 104,
      tp2: 108,
      tp3: 112,
      createdAt: CREATED,
      candles: [{ time: CREATION_MINUTE + 60, high: 104.5, low: 94.8, close: 101 }],
      lastPrice: 101,
    });
    expect(result.status).toBe("SL_HIT");
    expect(result.hitPrice).toBe(95);
  });

  it("does not skip the creation-minute candle", () => {
    const result = evaluateHits({
      direction: "LONG",
      entry: 100,
      sl: 95,
      tp1: 104,
      tp2: 108,
      tp3: 112,
      createdAt: CREATED,
      candles: [{ time: CREATION_MINUTE, high: 104.1, low: 99.9, close: 103.9 }],
      lastPrice: 101,
    });
    expect(result.status).toBe("TP1_HIT");
    expect(result.closed).toBe(true);
  });

  it("calculates liquidation price and warns when SL is beyond it", () => {
    const longLiq = estimateLiquidationPrice("LONG", 100, 20, tradingConfig.maintenanceMarginPct);
    const shortLiq = estimateLiquidationPrice("SHORT", 100, 20, tradingConfig.maintenanceMarginPct);
    expect(longLiq).toBeCloseTo(95.5, 6);
    expect(shortLiq).toBeCloseTo(104.5, 6);
    expect(slBeyondLiquidation("LONG", 95, longLiq)).toBe(true);
    expect(slBeyondLiquidation("LONG", 96, longLiq)).toBe(false);
    expect(slBeyondLiquidation("SHORT", 105, shortLiq)).toBe(true);
    expect(slBeyondLiquidation("SHORT", 104, shortLiq)).toBe(false);
  });

  it("backfills missed 1m candles after downtime", async () => {
    const saved = await persistSignal(fakeSignal({ id: "ETH_USDT-1h-LONG-1700000100", symbol: "ETH_USDT" }), "manual");
    await sql(`update signals set created_at = $2::timestamptz, last_checked_at = $2::timestamptz where id = $1`, [saved.id, CREATED]);

    await checkHits({
      feed: {
        getTickers: async () => ({ data: [{ symbol: "ETH_USDT", lastPrice: 101 }] }),
        getMinuteKlines: async () => [
          { time: CREATION_MINUTE, high: 100.4, low: 99.7, close: 100.1 },
          { time: CREATION_MINUTE + 60, high: 101.2, low: 100.0, close: 101.0 },
          { time: CREATION_MINUTE + 120, high: 104.3, low: 100.8, close: 104.1 },
        ],
      },
    });

    const rows = await sql<{ status: string; closed_at: string | null }>(`select status, closed_at from signals where id = $1`, [saved.id]);
    expect(rows[0].status).toBe("TP1_HIT");
    expect(rows[0].closed_at).toBeTruthy();
  });

  it("aggregates DB counters with separate TP counts, win rate, and editable fee", async () => {
    const tp1 = await persistSignal(fakeSignal({ id: "AAA-1", symbol: "AAA_USDT", candleTime: 1 }), "manual");
    const tp2 = await persistSignal(fakeSignal({ id: "BBB-1", symbol: "BBB_USDT", candleTime: 2, tp1: 103, tp2: 108 }), "manual");
    const sl = await persistSignal(fakeSignal({ id: "CCC-1", symbol: "CCC_USDT", candleTime: 3 }), "manual");
    await persistSignal(fakeSignal({ id: "DDD-1", symbol: "DDD_USDT", candleTime: 4 }), "manual");

    await sql(
      `update signals set status = 'TP1_HIT', closed_at = now(), exit_price = 104, hit_price = 104, pnl_pct = $2 where id = $1`,
      [tp1.id, leveragedPnlPct("LONG", 100, 104, 20, 0.1)],
    );
    await sql(
      `update signals set status = 'TP2_HIT', closed_at = now(), exit_price = 108, hit_price = 108, pnl_pct = $2 where id = $1`,
      [tp2.id, leveragedPnlPct("LONG", 100, 108, 20, 0.1)],
    );
    await sql(
      `update signals set status = 'SL_HIT', closed_at = now(), exit_price = 95, hit_price = 95, pnl_pct = $2 where id = $1`,
      [sl.id, leveragedPnlPct("LONG", 100, 95, 20, 0.1)],
    );

    const summary = await summarizeFromDb(0.1);
    expect(summary.totalSignals).toBe(4);
    expect(summary.activeSignals).toBe(1);
    expect(summary.tp1Hits).toBe(1);
    expect(summary.tp2Hits).toBe(1);
    expect(summary.tp3Hits).toBe(0);
    expect(summary.tpHits).toBe(2);
    expect(summary.slHits).toBe(1);
    expect(summary.winRate).toBeCloseTo((2 / 3) * 100, 6);
    const expected =
      leveragedPnlPct("LONG", 100, 104, 20, 0.1) +
      leveragedPnlPct("LONG", 100, 108, 20, 0.1) +
      leveragedPnlPct("LONG", 100, 95, 20, 0.1);
    expect(summary.cumulativePnlPct).toBeCloseTo(expected, 4);

    const higherFee = await summarizeFromDb(0.2);
    expect(higherFee.cumulativePnlPct).toBeCloseTo(expected - 0.3, 4);
  });
});
