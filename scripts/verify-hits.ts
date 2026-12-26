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
  candles: [
    { time: created + 60, high: 104.2, low: 99.5, close: 103.8 },
    { time: created + 120, high: 108.4, low: 103.1, close: 108.1 },
  ],
  lastPrice: 108.1,
});
assert(longTp.status === "TP2_HIT", `expected LONG TP2_HIT, got ${longTp.status}`);
assert(longTp.tp1HitAt && longTp.tp2HitAt && !longTp.tp3HitAt, "LONG TP1/TP2 timestamps missing");
assert(longTp.hitPrice === 108, "LONG TP2 hit price should be the TP2 level");

const longSl = evaluateHits({
  direction: "LONG",
  entry: 100,
  sl: 95,
  tp1: 104,
  tp2: 108,
  tp3: 112,
  createdAt,
  candles: [{ time: created + 60, high: 101, low: 94.8, close: 95.2 }],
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
  candles: [{ time: created + 60, high: 100.4, low: 87.5, close: 88.2 }],
  lastPrice: 88.2,
});
assert(shortTp.status === "TP3_HIT", `expected SHORT TP3_HIT, got ${shortTp.status}`);
assert(shortTp.tp1HitAt && shortTp.tp2HitAt && shortTp.tp3HitAt, "SHORT TP timestamps missing");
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
