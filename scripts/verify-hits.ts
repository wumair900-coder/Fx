import { evaluateHits } from "../src/lib/hits.ts";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}

const createdAt = "2026-12-26T00:00:00.000Z";
const created = Math.floor(new Date(createdAt).getTime() / 1000);

const longTp = evaluateHits({
  direction: "LONG",
  entry: 100,
  sl: 95,
  tp1: 104,
  tp2: 108,
  tp3: 112,
  createdAt,
  candles: [{ time: created, high: 104.2, low: 99.5, close: 103.8 }],
  lastPrice: 103.8,
  leverage: 20,
  feePct: 0.1,
});
assert(longTp.status === "TP1_HIT", `expected LONG TP1_HIT, got ${longTp.status}`);
assert(longTp.closed, "LONG TP1 should close tracking");
assert(longTp.hitPrice === 104, "LONG TP1 hit price should be the TP1 level");
assert(Math.abs(longTp.pnlPercent - 79.9) < 1e-6, `expected 20x TP1 PnL 79.9, got ${longTp.pnlPercent}`);

const longSl = evaluateHits({
  direction: "LONG",
  entry: 100,
  sl: 95,
  tp1: 104,
  tp2: 108,
  tp3: 112,
  createdAt,
  candles: [{ time: created, high: 101, low: 94.8, close: 95.2 }],
  lastPrice: 95.2,
});
assert(longSl.status === "SL_HIT", `expected LONG SL_HIT, got ${longSl.status}`);
assert(longSl.hitPrice === 95, "LONG SL hit price should be the SL level");
assert(longSl.pnlPercent < 0, "LONG SL PnL should be negative");

const shortTp = evaluateHits({
  direction: "SHORT",
  entry: 100,
  sl: 105,
  tp1: 96,
  tp2: 92,
  tp3: 88,
  createdAt,
  candles: [{ time: created, high: 100.4, low: 87.5, close: 88.2 }],
  lastPrice: 88.2,
});
assert(shortTp.status === "TP3_HIT", `expected SHORT TP3_HIT, got ${shortTp.status}`);
assert(shortTp.closed, "SHORT TP3 should close tracking");
assert(shortTp.pnlPercent > 0, "SHORT TP3 PnL should be positive");

const shortSl = evaluateHits({
  direction: "SHORT",
  entry: 100,
  sl: 105,
  tp1: 96,
  tp2: 92,
  tp3: 88,
  createdAt,
  candles: [],
  lastPrice: 105.4,
  markPrice: 105.1,
});
assert(shortSl.status === "SL_HIT", `expected SHORT SL_HIT from live mark, got ${shortSl.status}`);

console.log("verify-hits: ok");
