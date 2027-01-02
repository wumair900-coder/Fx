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
const rejectedRisk = await sql<{ id: string }>("select id from signals where id = $1", [risky.id]);
assert(!rejectedRisk[0], "new signal with SL beyond liquidation should not be published");

const legacyRisk = fakeSignal({
  id: "LEGACY_RISK_USDT-1h-LONG-test",
  symbol: "LEGACY_RISK_USDT",
  sl: 98,
});
await persistSignals([legacyRisk], "manual");
await sql(
  `update signals set sl = 95, sl_pct = 5, liquidation_price = $2, sl_beyond_liquidation = true where id = $1`,
  [legacyRisk.id, liquidationPrice("LONG", 100, 20)],
);
const riskRow = await sql<{ sl_beyond_liquidation: boolean; liquidation_price: number; sl: number; status: string }>(
  "select sl_beyond_liquidation, liquidation_price, sl, status from signals where id = $1",
  [legacyRisk.id],
);
assert(riskRow[0], "legacy open risk signal missing");
assert(riskRow[0].status === "ACTIVE" || riskRow[0].status === "OPEN", "legacy open signal should keep working");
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
const hold = fakeSignal({
  id: "HOLD_USDT-15m-LONG-open",
  symbol: "HOLD_USDT",
  timeframe: "15m",
  sl: 98,
  tp1: 110,
  tp2: 111,
  tp3: 112,
  timestamp: openedAt.toISOString(),
  candleTime: Math.floor(openedAt.getTime() / 1000),
});
await persistSignals([hold], "manual");
const holdCandles = [];
for (let time = Math.floor(openedAt.getTime() / 1000) - 60; time <= Math.floor(Date.now() / 1000); time += 60) {
  holdCandles.push({
    time,
    high: 100.6,
    low: 99.4,
    close: 100.2,
  });
}
setPriceFeed({
  async getQuotes() {
    return new Map([["HOLD_USDT", { lastPrice: 100.3, markPrice: 100.3 }]]);
  },
  async getCandles(symbol) {
    return symbol === "HOLD_USDT" ? holdCandles : [];
  },
});
await runMonitorCycle();
const afterHold = await sql<{
  status: string;
  entry: number;
  tp1: number;
  sl: number;
  close_price: number | null;
  closed_at: string | Date | null;
}>("select status, entry, tp1, sl, close_price, closed_at from signals where id = $1", [hold.id]);
assert(afterHold[0]?.status === "ACTIVE" || afterHold[0]?.status === "OPEN", `signal older than 15m should stay open until TP/SL, got ${afterHold[0]?.status}`);
assert(Number(afterHold[0]?.entry) === 100 && Number(afterHold[0]?.tp1) === 110 && Number(afterHold[0]?.sl) === 98, "open hold mutated locked levels");
assert(afterHold[0]?.close_price == null, "open signal should not save a time-close price");
assert(afterHold[0]?.closed_at == null, "open signal should not save closed_at after 15m");

const historicalWin = fakeSignal({
  id: "HISTWIN_USDT-15m-LONG-time",
  symbol: "HISTWIN_USDT",
  timeframe: "15m",
  sl: 98,
  tp1: 110,
  tp2: 111,
  tp3: 112,
});
await persistSignals([historicalWin], "manual");
await sql(
  `update signals
   set status = 'TIME_CLOSE', close_reason = '15m scalping time close', close_price = 100.4, exit_price = 100.4,
       closed_at = now(), pnl_percent = 0.4, leveraged_pnl = $2
   where id = $1`,
  [historicalWin.id, Number((0.4 * 20 - 0.1 * 20 * 2).toFixed(4))],
);
const historicalLoss = fakeSignal({
  id: "HISTLOSS_USDT-15m-LONG-time",
  symbol: "HISTLOSS_USDT",
  timeframe: "15m",
  sl: 98,
  tp1: 110,
  tp2: 111,
  tp3: 112,
});
await persistSignals([historicalLoss], "manual");
await sql(
  `update signals
   set status = 'TIME_CLOSE', close_reason = '15m scalping time close', close_price = 99.6, exit_price = 99.6,
       closed_at = now(), pnl_percent = -0.4, leveraged_pnl = $2
   where id = $1`,
  [historicalLoss.id, Number((-0.4 * 20 - 0.1 * 20 * 2).toFixed(4))],
);
const afterHistorical = await sql<{ id: string; status: string; close_reason: string | null }>(
  "select id, status, close_reason from signals where id in ($1, $2)",
  [historicalWin.id, historicalLoss.id],
);
assert(afterHistorical.every((row) => row.status === "TIME_CLOSE"), "historical TIME_CLOSE rows were reopened or rewritten");
assert(afterHistorical.every((row) => row.close_reason === "15m scalping time close"), "historical close_reason was lost");
const timeCloseHistory = await listHistory(0.1);
const winClose = timeCloseHistory.signals.find((signal) => signal.id === historicalWin.id);
const lossClose = timeCloseHistory.signals.find((signal) => signal.id === historicalLoss.id);
assert(winClose?.status === "TIME_CLOSE", `historical TIME_CLOSE missing from history, got ${winClose?.status}`);
assert(winClose?.closeReason === "15m scalping time close", "history dropped historical close_reason");
assert(winClose?.result === "WIN", `positive historical time-close PnL should be WIN, got ${winClose?.result}`);
assert(lossClose?.result === "LOSS", `non-positive historical time-close PnL should be LOSS, got ${lossClose?.result}`);
assert(timeCloseHistory.summary.closed >= 4, "historical TIME_CLOSE rows were not included in closed counters");
assert(timeCloseHistory.summary.active >= 1, "open hold signal disappeared from active counters");

const { getAppSettings, updateAppSettings } = await import("../src/lib/settings.ts");
await sql(
  `insert into app_settings (key, value, updated_at) values
     ('scalping_mode_enabled', 'true', now()),
     ('max_hold_minutes', '15', now()),
     ('signal_cadence_minutes', '15', now()),
     ('scalp_scan_15m', '1', now())
   on conflict (key) do update set value = excluded.value, updated_at = now()`,
);
const defaults = await getAppSettings();
assert(!("scalpingModeEnabled" in defaults) && !("maxHoldMinutes" in defaults) && !("signalCadenceMinutes" in defaults), "legacy scalping keys leaked into live settings");
assert(defaults.defaultLeverage === 20, "legacy scalping settings broke default leverage");
const saved = await updateAppSettings({
  defaultLeverage: 20,
  defaultFeePct: 0.1,
  scalpingModeEnabled: true,
  maxHoldMinutes: 15,
  signalCadenceMinutes: 15,
});
assert(saved.defaultLeverage === 20 && saved.defaultFeePct === 0.1, "saving settings failed when legacy scalping keys were present");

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
