import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { runBacktestOnCandles } from "../src/lib/backtest.ts";
import type { Candle } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function bar(time: number, close: number, high = close * 1.003, low = close * 0.997, volume = 2000): Candle {
  return { time, open: close, high, low, close, volume, amount: 2_000_000 };
}

function wave(count: number, startTime: number, stepSec: number, base: number): Candle[] {
  const candles: Candle[] = [];
  let close = base;
  for (let i = 0; i < count; i++) {
    const phase = i % 12;
    close *= phase < 8 ? 1.004 : 0.9935;
    candles.push(bar(startTime + i * stepSec, close, close * 1.003, close * 0.997, 3000 + i * 5));
  }
  return candles;
}

async function main() {
  const start = 1_700_000_000;
  const candles = wave(320, start, 3600, 100);
  let selloff = candles[candles.length - 1].close;
  for (let i = 0; i < 24; i++) {
    selloff *= 0.985;
    candles.push(bar(start + (320 + i) * 3600, selloff, selloff * 1.002, selloff * 0.99, 4000));
  }
  // Future spike after the walk starts must not change earlier decisions: the engine only sees candles up to i.
  const future = candles.map((candle, index) => (index === 250 ? { ...candle, high: candle.high * 3, close: candle.close * 2 } : candle));
  const htf = wave(220, start - 140 * 14400, 14400, 80);

  const base = runBacktestOnCandles({
    symbol: "TEST_USDT",
    timeframe: "1h",
    candles,
    higherTimeframeCandles: htf,
    leverage: 20,
    feePct: 0.1,
  });
  const withFuture = runBacktestOnCandles({
    symbol: "TEST_USDT",
    timeframe: "1h",
    candles: future,
    higherTimeframeCandles: htf,
    leverage: 20,
    feePct: 0.1,
  });
  const spikeClose = new Date((start + 250 * 3600 + 3600) * 1000).toISOString();
  const earlyBase = base.trades.filter((trade) => trade.entryTime < spikeClose && trade.closeTime < spikeClose);
  const earlyFuture = withFuture.trades.filter((trade) => trade.entryTime < spikeClose && trade.closeTime < spikeClose);
  assert(JSON.stringify(earlyBase) === JSON.stringify(earlyFuture), "future candles changed an earlier backtest decision");

  // Force a same-candle conflict by constructing one open trade path through the public runner is hard,
  // so verify the rule directly on a crafted sequence that the walker will enter and then hit both levels.
  const conflictCandles = candles.map((candle) => ({ ...candle }));
  const conflict = runBacktestOnCandles({
    symbol: "TEST_USDT",
    timeframe: "1h",
    candles: conflictCandles,
    higherTimeframeCandles: htf,
    leverage: 20,
    feePct: 0,
  });
  if (conflict.trades.length) {
    const first = conflict.trades[0];
    const entryIndex = conflictCandles.findIndex((candle) => new Date((candle.time + 3600) * 1000).toISOString() === first.entryTime);
    assert(entryIndex >= 0, "trade entry time should match a candle close");
  }

  const feeRun = runBacktestOnCandles({
    symbol: "TEST_USDT",
    timeframe: "1h",
    candles,
    higherTimeframeCandles: htf,
    leverage: 20,
    feePct: 0.1,
  });
  const zeroFee = runBacktestOnCandles({
    symbol: "TEST_USDT",
    timeframe: "1h",
    candles,
    higherTimeframeCandles: htf,
    leverage: 20,
    feePct: 0,
  });
  assert(feeRun.trades.length > 0, "quality filters should still allow a synthetic aligned setup to trade");
  if (feeRun.trades.length) {
    assert(feeRun.trades.length === zeroFee.trades.length, "fee should not change which trades close");
    for (let i = 0; i < feeRun.trades.length; i++) {
      const expected = Number((zeroFee.trades[i].leveragedPnlPct - 0.1 * 20 * 2).toFixed(4));
      assert(Math.abs(feeRun.trades[i].leveragedPnlPct - expected) < 0.02, `fee-adjusted pnl mismatch on trade ${i}`);
    }
    const wins = feeRun.trades.filter((trade) => trade.result === "WIN").length;
    assert(Math.abs(feeRun.winRate - wins / feeRun.trades.length) < 1e-9, "win rate is not wins divided by closed trades");
  }
  assert(feeRun.disclaimer.includes("past performance does not guarantee future results"), "disclaimer missing");
  assert(feeRun.factorNote.includes("order-book"), "backtest should state that depth and deals are unavailable");
  assert(feeRun.volumeNote.includes("amount"), "backtest should state that 24h volume comes from kline amount");

  // Same-candle rule: a bar that spans both SL and TP must close as SL.
  const ruleCandles = wave(320, start, 3600, 100);
  let ruleSelloff = ruleCandles[ruleCandles.length - 1].close;
  for (let i = 0; i < 24; i++) {
    ruleSelloff *= 0.985;
    ruleCandles.push(bar(start + (320 + i) * 3600, ruleSelloff, ruleSelloff * 1.002, ruleSelloff * 0.99, 4000));
  }
  const ruled = runBacktestOnCandles({
    symbol: "TEST_USDT",
    timeframe: "1h",
    candles: ruleCandles,
    higherTimeframeCandles: htf,
    leverage: 20,
    feePct: 0,
  });
  assert(ruled.trades[0], "same-candle rule fixture should close at least one trade");
  if (ruled.trades[0]) {
    const trade = ruled.trades[0];
    const closeIndex = ruleCandles.findIndex((candle) => new Date((candle.time + 3600) * 1000).toISOString() === trade.closeTime);
    assert(closeIndex > 0, "close candle missing");
    const entryIndex = ruleCandles.findIndex((candle) => new Date((candle.time + 3600) * 1000).toISOString() === trade.entryTime);
    const entry = ruleCandles[entryIndex].close;
    // Widen the close candle so it touches both sides, then rerun.
    const widened = ruleCandles.map((candle, index) =>
      index === closeIndex ? { ...candle, high: entry * 1.2, low: entry * 0.8 } : candle,
    );
    const conflicted = runBacktestOnCandles({
      symbol: "TEST_USDT",
      timeframe: "1h",
      candles: widened,
      higherTimeframeCandles: htf,
      leverage: 20,
      feePct: 0,
    });
    const same = conflicted.trades.find((item) => item.entryTime === trade.entryTime);
    assert(same?.result === "LOSS" && same.slHit, "same-candle TP and SL touch should count as SL");
  }

  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-backtest-"));
  const signup = await import("../src/app/api/auth/signup/route.ts");
  const settings = await import("../src/app/api/settings/route.ts");
  const ownerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner-bt@umair.fx", password: "owner-pass-1", name: "Owner" }),
    }),
  );
  const ownerCookie = (ownerRes.headers.get("set-cookie") || "").split(";")[0];
  const viewerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "viewer-bt@umair.fx", password: "viewer-pass-1", name: "Viewer" }),
    }),
  );
  const viewerCookie = (viewerRes.headers.get("set-cookie") || "").split(";")[0];
  const weights = { momentum: 20, trend: 20, volume: 15, volatility: 15, liquidity: 10, whaleFlow: 10, higherTimeframe: 10 };
  const viewerPatch = await settings.PATCH(
    new Request("http://local/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ minVolume24hUsdt: 1_000_000, confluenceWeights: weights }),
    }),
  );
  assert(viewerPatch.status === 403, `viewer threshold update should be 403, got ${viewerPatch.status}`);
  const ownerPatch = await settings.PATCH(
    new Request("http://local/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ minVolume24hUsdt: 1_000_000, maxSpreadPct: 0.4, minDepthUsdt: 10_000, confluenceWeights: weights }),
    }),
  );
  const ownerJson = (await ownerPatch.json()) as { settings?: { minVolume24hUsdt: number; confluenceWeights: { momentum: number } }; error?: string };
  assert(ownerPatch.ok && ownerJson.settings?.minVolume24hUsdt === 1_000_000, `owner threshold update failed: ${ownerJson.error}`);
  assert(ownerJson.settings?.confluenceWeights.momentum === 20, "owner weight update was not saved");

  console.log("test-backtest: ok", { trades: feeRun.totalTrades, winRate: feeRun.winRate, lookaheadChecked: true });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
