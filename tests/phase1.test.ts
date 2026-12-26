import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tradingConfig } from "@/config/trading";
import { closeDb, resetDbForTests, sql, withDbRetry } from "@/lib/db";
import { enrichDailySignals, persistSignal, persistSignals } from "@/lib/store";
import type { Signal } from "@/lib/types";

function fakeSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    id: "BTC_USDT-1h-LONG-1700000000",
    symbol: "BTC_USDT",
    displayName: "BTC_USDT PERPETUAL",
    direction: "LONG",
    timeframe: "1h",
    candleTime: 1_700_000_000,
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
    timestamp: "2026-12-26T00:00:00.000Z",
    source: "live",
    status: "ACTIVE",
    pnlPercent: 0,
    ...overrides,
  };
}

describe("Phase 1 database and saving", () => {
  beforeEach(async () => {
    process.env.FX_TEST_DB = "1";
    await resetDbForTests();
  });

  afterEach(async () => {
    await closeDb();
  });

  it("exposes the required trading config defaults", () => {
    expect(tradingConfig.defaultLeverage).toBe(20);
    expect(tradingConfig.defaultFeePct).toBe(0.1);
    expect(tradingConfig.whaleThresholdUsd).toBe(50_000);
    expect(tradingConfig.dbSaveMaxRetries).toBe(3);
    expect(tradingConfig.backupRetentionDays).toBe(14);
  });

  it("retries transient database failures and then succeeds", async () => {
    let attempts = 0;
    const result = await withDbRetry(async () => {
      attempts += 1;
      if (attempts < 3) {
        const error = new Error("connection terminated unexpectedly") as Error & { code?: string };
        error.code = "08006";
        throw error;
      }
      return "saved";
    });
    expect(result).toBe("saved");
    expect(attempts).toBe(3);
  });

  it("saves a signal, verifies the row, and stores default leverage", async () => {
    const saved = await persistSignal(fakeSignal(), "manual");
    expect(saved.symbol).toBe("BTC_USDT");
    expect(saved.entry).toBe(100);
    expect(saved.tp1).toBe(104);
    expect(saved.sl).toBe(95);
    expect(saved.leverage).toBe(20);
    expect(saved.createdAt).toMatch(/Z$/);

    const rows = await sql<{ id: string; leverage: number; candle_time: string }>(
      `select id, leverage, candle_time from signals where symbol = $1`,
      ["BTC_USDT"],
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].leverage)).toBe(20);
    expect(new Date(rows[0].candle_time).toISOString()).toBe(new Date(1_700_000_000 * 1000).toISOString());
  });

  it("prevents duplicate signals for the same symbol, timeframe, and candle_time", async () => {
    const first = await persistSignal(fakeSignal(), "daily");
    const second = await persistSignal(
      fakeSignal({
        id: "BTC_USDT-1h-LONG-rescanned",
        entry: 101,
        tp1: 105,
        tp2: 109,
        tp3: 113,
        sl: 96,
      }),
      "daily",
    );
    expect(second.id).toBe(first.id);
    expect(second.entry).toBe(100);
    expect(second.tp1).toBe(104);
    expect(second.sl).toBe(95);

    const rows = await sql<{ count: string }>(`select count(*)::text as count from signals`);
    expect(Number(rows[0].count)).toBe(1);
  });

  it("returns saved immutable levels from enrichDailySignals", async () => {
    await persistSignals([fakeSignal()], "daily");
    const enriched = await enrichDailySignals([
      fakeSignal({
        entry: 101.5,
        tp1: 106,
        tp2: 110,
        tp3: 114,
        sl: 97,
      }),
    ]);
    expect(enriched[0].entry).toBe(100);
    expect(enriched[0].tp1).toBe(104);
    expect(enriched[0].tp2).toBe(108);
    expect(enriched[0].tp3).toBe(112);
    expect(enriched[0].sl).toBe(95);
  });

  it("rejects updates to entry, tp1, tp2, tp3, sl, and candle_time", async () => {
    const saved = await persistSignal(fakeSignal(), "manual");
    await expect(sql(`update signals set entry = 999 where id = $1`, [saved.id])).rejects.toThrow(/immutable/i);
    await expect(sql(`update signals set tp1 = 999 where id = $1`, [saved.id])).rejects.toThrow(/immutable/i);
    await expect(sql(`update signals set tp2 = 999 where id = $1`, [saved.id])).rejects.toThrow(/immutable/i);
    await expect(sql(`update signals set tp3 = 999 where id = $1`, [saved.id])).rejects.toThrow(/immutable/i);
    await expect(sql(`update signals set sl = 1 where id = $1`, [saved.id])).rejects.toThrow(/immutable/i);
    await expect(sql(`update signals set candle_time = now() where id = $1`, [saved.id])).rejects.toThrow(/immutable/i);

    const rows = await sql<{ entry: number; tp1: number; sl: number }>(`select entry, tp1, sl from signals where id = $1`, [
      saved.id,
    ]);
    expect(Number(rows[0].entry)).toBe(100);
    expect(Number(rows[0].tp1)).toBe(104);
    expect(Number(rows[0].sl)).toBe(95);
  });
});
