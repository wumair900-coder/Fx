import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Signal } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function fakeSignal(overrides: Partial<Signal> & Pick<Signal, "id" | "symbol" | "sl">): Signal {
  const entry = overrides.entry ?? 100;
  const tp = overrides.tp1 ?? 102;
  return {
    displayName: overrides.symbol,
    direction: "LONG",
    timeframe: "1h",
    entry,
    entryLow: entry,
    entryHigh: entry,
    tp1: tp,
    tp2: overrides.tp2 ?? tp,
    tp3: overrides.tp3 ?? tp,
    tp1Pct: 2,
    tp2Pct: 2,
    tp3Pct: 2,
    slPct: 2,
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
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-test-"));

  const { persistSignals, listHistory, listTrackerLogs } = await import("../src/lib/store.ts");
  const { sql } = await import("../src/lib/db.ts");
  const { runMonitorCycle, setPriceFeed } = await import("../src/lib/tracker.ts");
  const { liquidationPrice, slBeyondLiquidation } = await import("../src/lib/leverage.ts");

  const createdAt = new Date().toISOString();
  const candleTime = Math.floor(Date.now() / 1000) - 120;
  const base = fakeSignal({
    id: "TEST_USDT-1h-LONG-test",
    symbol: "TEST_USDT",
    sl: 98,
    timestamp: createdAt,
    candleTime,
  });

await persistSignals([base], "manual");
const savedRows = await sql<{
  id: string;
  created_at: string | Date;
  leverage: number;
  liquidation_price: number;
  status: string;
  sl_beyond_liquidation: boolean;
}>("select id, created_at, leverage, liquidation_price, status, sl_beyond_liquidation from signals where id = $1", [base.id]);
assert(savedRows[0], "signal was not saved");
assert(Number(savedRows[0].leverage) === 20, `expected 20x leverage, got ${savedRows[0].leverage}`);
const expectedLiq = liquidationPrice("LONG", 100, 20);
assert(Math.abs(Number(savedRows[0].liquidation_price) - expectedLiq) < 1e-8, "liquidation price mismatch");
const createdIso = new Date(savedRows[0].created_at).toISOString();
assert(createdIso.endsWith("Z"), `created_at is not UTC ISO: ${createdIso}`);
assert(savedRows[0].status === "ACTIVE" || savedRows[0].status === "OPEN", `unexpected open status ${savedRows[0].status}`);

await persistSignals([{ ...base, entry: 111, tp1: 120, tp2: 121, tp3: 122, sl: 90 }], "manual");
const immutable = await sql<{ entry: number; tp1: number; tp2: number; tp3: number; sl: number }>(
  "select entry, tp1, tp2, tp3, sl from signals where id = $1",
  [base.id],
);
assert(Number(immutable[0]?.entry) === 100, "saved entry was mutated");
assert(Number(immutable[0]?.tp1) === 102 && Number(immutable[0]?.sl) === 98, "saved TP/SL levels were mutated");

await persistSignals(
  [
    fakeSignal({
      id: "TEST_USDT-1h-LONG-duplicate",
      symbol: "TEST_USDT",
      sl: 97,
      candleTime,
    }),
  ],
  "manual",
);
const countRows = await sql<{ n: number }>("select count(*)::int as n from signals where symbol = $1", ["TEST_USDT"]);
assert(Number(countRows[0]?.n) === 1, `duplicate symbol+timeframe+candle was not blocked, count=${countRows[0]?.n}`);

setPriceFeed({
  async getQuotes() {
    return new Map([["TEST_USDT", { lastPrice: 102, markPrice: 102 }]]);
  },
  async getCandles() {
    return [];
  },
});
await runMonitorCycle();

const afterTp = await sql<{
  status: string;
  closed_at: string | Date | null;
  close_price: number | null;
  leveraged_pnl: number | null;
}>("select status, closed_at, close_price, leveraged_pnl from signals where id = $1", [base.id]);
assert(afterTp[0], "TP signal missing after monitor");
assert(
  afterTp[0].status === "TP3_HIT" || afterTp[0].status === "TP_HIT" || afterTp[0].status === "TP1_HIT",
  `expected TP hit, got ${afterTp[0].status}`,
);
assert(afterTp[0].closed_at, "closed_at was not saved");
assert(new Date(afterTp[0].closed_at).toISOString().endsWith("Z"), "closed_at is not UTC");
assert(Number(afterTp[0].close_price) === 102, `expected close_price 102, got ${afterTp[0].close_price}`);
const zeroFee = await listHistory(0);
const defaultFee = await listHistory(0.1);
const zeroFeeSignal = zeroFee.signals.find((signal) => signal.id === base.id);
const feeSignal = defaultFee.signals.find((signal) => signal.id === base.id);
assert(zeroFeeSignal?.leveragedPnlPct === 40, `0% fee leveraged profit should be +40, got ${zeroFeeSignal?.leveragedPnlPct}`);
assert(feeSignal?.leveragedPnlPct === 36, `0.1% fee leveraged profit should be +36, got ${feeSignal?.leveragedPnlPct}`);
assert(feeSignal?.result === "WIN", `TP close should be WIN, got ${feeSignal?.result}`);

const logs = await listTrackerLogs(200);
assert(logs.some((log) => log.event_type === "CHECK" && log.signal_id === base.id), "check log missing");
assert(
  logs.some((log) => log.event_type === "STATUS_CHANGE" && log.signal_id === base.id && String(log.new_status).includes("TP")),
  "status-change log missing",
);

const conflict = fakeSignal({
  id: "TEST_USDT-1h-LONG-conflict",
  symbol: "CONFLICT_USDT",
  sl: 98,
});
await persistSignals([conflict], "manual");
const conflictCreated = Math.floor(Date.now() / 1000) - 30;
setPriceFeed({
  async getQuotes(symbols) {
    return new Map(symbols.map((symbol) => [symbol, { lastPrice: 100, markPrice: 100 }]));
  },
  async getCandles(symbol) {
    if (symbol !== "CONFLICT_USDT") return [];
    return [{ time: conflictCreated, high: 103, low: 97, close: 100 }];
  },
});
await runMonitorCycle();
const afterConflict = await sql<{ status: string; close_price: number | null; leveraged_pnl: number | null }>(
  "select status, close_price, leveraged_pnl from signals where id = $1",
  [conflict.id],
);
assert(afterConflict[0]?.status === "SL_HIT", `same-candle conflict should be SL, got ${afterConflict[0]?.status}`);
assert(Number(afterConflict[0]?.close_price) === 98, `conflict close_price should be SL 98, got ${afterConflict[0]?.close_price}`);
assert(Number(afterConflict[0]?.leveraged_pnl) < 0, "conflict leveraged PnL should be negative");
const conflictHistory = await listHistory(0.1);
const conflictSignal = conflictHistory.signals.find((signal) => signal.id === conflict.id);
assert(conflictSignal?.result === "LOSS", `SL close should be LOSS, got ${conflictSignal?.result}`);
assert((conflictSignal?.leveragedPnlPct ?? 0) < 0, "LOSS net leveraged PnL should be negative");

const risky = fakeSignal({
  id: "RISK_USDT-1h-LONG-test",
  symbol: "RISK_USDT",
  sl: 95,
});
await persistSignals([risky], "manual");
const riskRow = await sql<{ sl_beyond_liquidation: boolean; liquidation_price: number; sl: number }>(
  "select sl_beyond_liquidation, liquidation_price, sl from signals where id = $1",
  [risky.id],
);
assert(riskRow[0], "risk signal missing");
assert(
  slBeyondLiquidation("LONG", Number(riskRow[0].sl), Number(riskRow[0].liquidation_price)) === true,
  "expected SL beyond liquidation",
);
assert(Boolean(riskRow[0].sl_beyond_liquidation) === true, "slBeyondLiquidation flag was not saved");

const history = await listHistory(0.1);
assert(history.summary.tpHits >= 1, "TP hits were not counted");
assert(history.summary.tp1Hits >= 1 && history.summary.tp2Hits >= 1 && history.summary.tp3Hits >= 1, "TP1/TP2/TP3 were not counted separately");
assert(history.summary.slHits >= 1, "SL hits were not counted");
assert(history.summary.winRate === 0.5, `expected win rate 0.5, got ${history.summary.winRate}`);
assert(Number.isFinite(history.summary.cumulativeLeveragedPnl), "cumulative leveraged PnL missing");
assert(history.signals.some((signal) => signal.result === "WIN"), "history missing WIN");
assert(history.signals.some((signal) => signal.result === "LOSS"), "history missing LOSS");

const openedAt = new Date(Date.now() - 16 * 60_000);
const deadlineSec = Math.floor(openedAt.getTime() / 1000) + 15 * 60;
const scalp = fakeSignal({
  id: "SCALP_USDT-15m-LONG-time",
  symbol: "SCALP_USDT",
  timeframe: "15m",
  sl: 90,
  tp1: 110,
  tp2: 111,
  tp3: 112,
  timestamp: openedAt.toISOString(),
  candleTime: Math.floor(openedAt.getTime() / 1000),
});
await persistSignals([scalp], "manual");
const scalpCandles = [];
for (let time = Math.floor(openedAt.getTime() / 1000) - 60; time <= deadlineSec + 120; time += 60) {
  const atDeadline = time + 60 === deadlineSec || (time < deadlineSec && time + 60 > deadlineSec - 60 && time + 60 <= deadlineSec);
  scalpCandles.push({
    time,
    high: time > deadlineSec ? 113 : 100.6,
    low: 99.4,
    close: time + 60 <= deadlineSec && time + 60 > deadlineSec - 60 ? 100.4 : 100.2,
  });
  void atDeadline;
}
setPriceFeed({
  async getQuotes() {
    return new Map([["SCALP_USDT", { lastPrice: 113, markPrice: 113 }]]);
  },
  async getCandles(symbol) {
    return symbol === "SCALP_USDT" ? scalpCandles : [];
  },
});
await runMonitorCycle();
const afterScalp = await sql<{
  status: string;
  entry: number;
  tp1: number;
  sl: number;
  close_price: number | null;
  exit_price: number | null;
  closed_at: string | Date | null;
  close_reason: string | null;
  created_at: string | Date;
  leveraged_pnl: number | null;
}>("select status, entry, tp1, sl, close_price, exit_price, closed_at, close_reason, created_at, leveraged_pnl from signals where id = $1", [scalp.id]);
assert(afterScalp[0]?.status === "TIME_CLOSE", `expected TIME_CLOSE, got ${afterScalp[0]?.status}`);
assert(Number(afterScalp[0]?.entry) === 100 && Number(afterScalp[0]?.tp1) === 110 && Number(afterScalp[0]?.sl) === 90, "time close mutated locked levels");
assert(Number(afterScalp[0]?.close_price) === 100.4, `time close should use the 15m candle close 100.4, got ${afterScalp[0]?.close_price}`);
assert(Number(afterScalp[0]?.exit_price) === 100.4, "exit_price was not saved");
assert(afterScalp[0]?.closed_at, "time close did not save closed_at");
assert(afterScalp[0]?.close_reason === "15m scalping time close", `unexpected close reason ${afterScalp[0]?.close_reason}`);
const scalpHistory = await listHistory(0.1);
const scalpSignal = scalpHistory.signals.find((signal) => signal.id === scalp.id);
const expectedPnl = Number((0.4 * 20 - 0.1 * 20 * 2).toFixed(4));
assert(scalpSignal?.leveragedPnlPct === expectedPnl, `expected fee-adjusted leveraged PnL ${expectedPnl}, got ${scalpSignal?.leveragedPnlPct}`);
assert(scalpSignal?.result === "WIN", `positive time-close PnL should be WIN, got ${scalpSignal?.result}`);
assert(scalpHistory.summary.closed >= 3, "time close was not included in closed counters");
assert(scalpHistory.summary.winRate > 0.5, `time-close WIN was not included in win rate, got ${scalpHistory.summary.winRate}`);

const lossOpened = new Date(Date.now() - 16 * 60_000);
const lossDeadline = Math.floor(lossOpened.getTime() / 1000) + 15 * 60;
const scalpLoss = fakeSignal({
  id: "SCALPLOSS_USDT-15m-LONG-time",
  symbol: "SCALPLOSS_USDT",
  timeframe: "15m",
  sl: 90,
  tp1: 110,
  tp2: 111,
  tp3: 112,
  timestamp: lossOpened.toISOString(),
  candleTime: Math.floor(lossOpened.getTime() / 1000),
});
await persistSignals([scalpLoss], "manual");
const lossCandles = [];
for (let time = Math.floor(lossOpened.getTime() / 1000) - 60; time <= lossDeadline; time += 60) {
  lossCandles.push({
    time,
    high: 100.2,
    low: 99.4,
    close: time + 60 <= lossDeadline && time + 60 > lossDeadline - 60 ? 99.6 : 99.8,
  });
}
setPriceFeed({
  async getQuotes() {
    return new Map([["SCALPLOSS_USDT", { lastPrice: 99.6, markPrice: 99.6 }]]);
  },
  async getCandles(symbol) {
    return symbol === "SCALPLOSS_USDT" ? lossCandles : [];
  },
});
await runMonitorCycle();
const lossHistory = await listHistory(0.1);
const lossSignal = lossHistory.signals.find((signal) => signal.id === scalpLoss.id);
assert(lossSignal?.status === "TIME_CLOSE", `losing scalp should time-close, got ${lossSignal?.status}`);
assert(lossSignal?.result === "LOSS", `non-positive time-close PnL should be LOSS, got ${lossSignal?.result}`);
assert((lossSignal?.leveragedPnlPct ?? 0) < 0, "losing time close should have negative leveraged PnL");

const { getAppSettings, updateAppSettings } = await import("../src/lib/settings.ts");
const defaults = await getAppSettings();
assert(defaults.scalpingModeEnabled === true && defaults.maxHoldMinutes === 15 && defaults.signalCadenceMinutes === 15, "scalping defaults missing");
const savedScalp = await updateAppSettings({ scalpingModeEnabled: true, maxHoldMinutes: 15, signalCadenceMinutes: 15 });
assert(savedScalp.maxHoldMinutes === 15 && savedScalp.signalCadenceMinutes === 15, "scalping settings were not persisted");

console.log("test-signal-tracking: ok");
console.log(
  JSON.stringify(
    {
      saved: savedRows[0],
      tp: afterTp[0],
      conflict: afterConflict[0],
      risk: riskRow[0],
      summary: history.summary,
    },
    null,
    2,
  ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
