import { GET as getHeatmap } from "../src/app/api/intel/liquidation-heatmap/route.ts";
import { GET as getStructure } from "../src/app/api/intel/market-structure/route.ts";
import { GET as getVolumeDelta } from "../src/app/api/intel/volume-delta/route.ts";
import {
  HEATMAP_MODEL_LABEL,
  buildLiquidationHeatmap,
  buildLiquidationZones,
} from "../src/lib/liquidationHeatmap.ts";
import {
  analyzeMarketStructure,
  detectFairValueGaps,
  detectLiquiditySweeps,
  detectOrderBlocks,
  detectStructureBreaks,
  findSwings,
} from "../src/lib/marketStructure.ts";
import { uniqueSignalsById, buildPerformanceReport } from "../src/lib/performance.ts";
import { clampLeverage, positionSize } from "../src/lib/risk.ts";
import {
  buildCvdSeries,
  buildVolumeDeltaSnapshot,
  pressureFromImbalance,
  volumeImbalancePct,
} from "../src/lib/volumeDelta.ts";
import type { Candle } from "../src/lib/types.ts";
import type { HistorySignal } from "../src/lib/store.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function candle(time: number, open: number, high: number, low: number, close: number, volume = 1000): Candle {
  return { time, open, high, low, close, volume };
}

function rangeCandles(count: number, start = 1_700_000_000): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const base = 100 + (i % 3) * 0.2;
    candles.push(candle(start + i * 3600, base, base + 1.2, base - 1.2, base + 0.1));
  }
  return candles;
}

async function read(res: Response) {
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

function fakeHistory(partial: Partial<HistorySignal> & Pick<HistorySignal, "id" | "symbol">): HistorySignal {
  return {
    displayName: partial.symbol,
    direction: "LONG",
    timeframe: "1h",
    entry: 100,
    entryLow: 100,
    entryHigh: 100,
    tp1: 102,
    tp2: 104,
    tp3: 106,
    sl: 98,
    tp1Pct: 2,
    tp2Pct: 4,
    tp3Pct: 6,
    slPct: 2,
    rr: 2,
    confidence: 80,
    leverageMin: 20,
    leverageMax: 20,
    reasons: ["intel"],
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
    lastPrice: 100,
    fundingRate: 0,
    change24h: 0,
    priceScale: 2,
    timestamp: "2026-12-01T00:00:00.000Z",
    source: "live",
    status: "ACTIVE",
    createdAt: "2026-12-01T00:00:00.000Z",
    origin: "manual",
    ...partial,
  };
}

async function main() {
  const mark = 100;
  const zones = buildLiquidationZones({
    markPrice: mark,
    holdVol: 1_000_000,
    swingHigh: 104,
    swingLow: 96,
  });
  assert(zones.some((zone) => zone.side === "long" && zone.price < mark), "long liquidation zones must sit below mark");
  assert(zones.some((zone) => zone.side === "short" && zone.price > mark), "short liquidation zones must sit above mark");
  assert(zones.filter((zone) => zone.leverage === 50 && zone.side === "long")[0].price > zones.filter((zone) => zone.leverage === 5 && zone.side === "long")[0].price, "higher leverage long liq sits closer to price");

  const heatmapCandles = rangeCandles(40);
  heatmapCandles[10] = candle(heatmapCandles[10].time, 100, 108, 99, 101);
  heatmapCandles[20] = candle(heatmapCandles[20].time, 100, 101, 92, 99);
  const heatmap = buildLiquidationHeatmap({
    symbol: "BTC_USDT",
    lastPrice: mark,
    markPrice: mark,
    holdVol: 1_000_000,
    contractSize: 0.0001,
    candles: heatmapCandles,
    fetchedAt: "2026-12-27T00:00:00.000Z",
    priceSource: "MEXC lastPrice and fairPrice",
    oiSource: "MEXC holdVol open interest",
  });
  assert(heatmap.stamp.kind === "inferred", "heatmap model must be labeled inferred/estimated");
  assert(heatmap.modelLabel === HEATMAP_MODEL_LABEL, "heatmap must use the required estimated-model label");
  assert(heatmap.stamp.source.includes("Estimated from live MEXC OI, swings & leverage tiers"), "heatmap source must name the estimation inputs");
  assert(!/exchange-private liquidation book(?!.*Not)/i.test(heatmap.stamp.source) || heatmap.stamp.source.includes("Not an exchange-private"), "heatmap must not claim a private liquidation book");
  assert(heatmap.priceStamp.kind === "exchange" && heatmap.oiStamp.kind === "exchange", "price and OI inputs stay labeled as exchange data");
  assert(heatmap.bins.length >= 12, "heatmap should build a horizontal intensity map");
  assert(heatmap.bins.some((bin) => bin.mid > mark && bin.shortIntensity >= 0), "short-liquidation bins sit above price");
  assert(heatmap.bins.some((bin) => bin.mid < mark && bin.longIntensity >= 0), "long-liquidation bins sit below price");
  assert(heatmap.sweepAreas.length === 2, "heatmap should mark potential sweep areas around swings");
  assert(heatmap.swingHigh >= 108 && heatmap.swingLow <= 92, "heatmap swings must come from the supplied candles");

  const deals = [
    { price: 100, volume: 8, side: "buy" as const, notional: 800, time: 1_700_000_000_000 },
    { price: 100, volume: 2, side: "sell" as const, notional: 200, time: 1_700_000_001_000 },
    { price: 101, volume: 6, side: "buy" as const, notional: 606, time: 1_700_000_002_000 },
  ];
  assert(volumeImbalancePct(14, 2) === 75, "imbalance math");
  assert(pressureFromImbalance(75) === "Aggressive Buying", "buy pressure label");
  assert(pressureFromImbalance(-20) === "Aggressive Selling", "sell pressure label");
  assert(pressureFromImbalance(3) === "Balanced", "balanced pressure label");
  const cvd = buildCvdSeries(deals);
  assert(cvd[0].cvd === 8 && cvd[1].cvd === 6 && cvd[2].cvd === 12, `CVD path mismatch: ${cvd.map((p) => p.cvd).join(",")}`);
  const delta = buildVolumeDeltaSnapshot({
    symbol: "BTC_USDT",
    deals,
    candles: [candle(1_700_000_000, 100, 101, 99, 100.5, 50)],
    timeframe: "15m",
    fetchedAt: "2026-12-27T00:00:00.000Z",
    dealSource: "MEXC Futures contract deals",
    candleSource: "Candle taker volume inferred from MEXC deals",
  });
  assert(delta.aggressiveBuyVolume === 14 && delta.aggressiveSellVolume === 2, "aggressive buy/sell volume");
  assert(delta.netVolumeDelta === 12, "net volume delta");
  assert(delta.cvd === 12, "CVD should equal the final cumulative delta");
  assert(delta.pressure === "Aggressive Buying", "fixture should read as aggressive buying");
  assert(delta.stamp.kind === "exchange", "deal flow must be labeled exchange data");
  assert(delta.candleStamp.kind === "inferred", "candle taker volume must be labeled inferred");
  assert(delta.candleTaker[0].coveredByDeals && delta.candleTaker[0].delta === 12, "deals should bucket into the matching candle");

  const start = 1_700_000_000;
  const structureCandles: Candle[] = [];
  const push = (i: number, open: number, high: number, low: number, close: number) => {
    structureCandles.push(candle(start + i * 3600, open, high, low, close));
  };
  for (let i = 0; i < 40; i++) push(i, 100, 100.4, 99.6, 100.05);
  // Confirmed swing high at 112, then a swing low at 90, without accidental intervening pivots.
  structureCandles[6] = candle(structureCandles[6].time, 100.2, 104, 100, 103.4);
  structureCandles[7] = candle(structureCandles[7].time, 103.4, 107, 103, 106.2);
  structureCandles[8] = candle(structureCandles[8].time, 106.2, 112, 105.8, 110.4);
  structureCandles[9] = candle(structureCandles[9].time, 110.2, 110.6, 104, 105);
  structureCandles[10] = candle(structureCandles[10].time, 105, 105.4, 100, 101);
  structureCandles[12] = candle(structureCandles[12].time, 100, 100.3, 96, 97);
  structureCandles[13] = candle(structureCandles[13].time, 97, 97.4, 93, 94);
  structureCandles[14] = candle(structureCandles[14].time, 94, 94.5, 90, 91.2);
  structureCandles[15] = candle(structureCandles[15].time, 91.4, 96, 91.1, 95.2);
  structureCandles[16] = candle(structureCandles[16].time, 95.2, 99, 95, 98.4);
  structureCandles[17] = candle(structureCandles[17].time, 98.6, 102, 98.2, 101.5);
  // Last bearish candle before the bullish BOS impulse.
  structureCandles[18] = candle(structureCandles[18].time, 102, 102.4, 99.2, 99.6);
  structureCandles[19] = candle(structureCandles[19].time, 99.8, 108, 99.6, 107.4);
  structureCandles[20] = candle(structureCandles[20].time, 107.6, 114.5, 107.2, 113.8);
  // Bullish FVG: candle 21 high 114, candle 23 low 116.
  structureCandles[21] = candle(structureCandles[21].time, 113.8, 114, 113.2, 113.6);
  structureCandles[22] = candle(structureCandles[22].time, 114.2, 117, 114.1, 116.4);
  structureCandles[23] = candle(structureCandles[23].time, 116.5, 118, 116, 117.2);
  structureCandles[24] = candle(structureCandles[24].time, 117.2, 118.4, 116.6, 117.8);
  structureCandles[25] = candle(structureCandles[25].time, 117.8, 119.2, 117.2, 118.6);
  structureCandles[26] = candle(structureCandles[26].time, 118.6, 120, 118.1, 119.2);
  structureCandles[27] = candle(structureCandles[27].time, 119, 119.3, 114, 115);
  structureCandles[28] = candle(structureCandles[28].time, 115, 115.4, 108, 109);
  structureCandles[29] = candle(structureCandles[29].time, 109.2, 112, 108.6, 111);
  // Bearish CHoCH: close below the swing low near 108.
  structureCandles[30] = candle(structureCandles[30].time, 110.6, 111, 104, 105);
  structureCandles[31] = candle(structureCandles[31].time, 105.2, 108, 104.8, 107);
  // Buy-side liquidity sweep: wick above swing high 120, close back below.
  structureCandles[32] = candle(structureCandles[32].time, 112, 121.5, 111.2, 118.4);
  structureCandles[33] = candle(structureCandles[33].time, 118, 118.6, 116, 117);
  structureCandles[34] = candle(structureCandles[34].time, 117, 117.4, 115.5, 116.2);

  const swings = findSwings(structureCandles);
  assert(swings.some((swing) => swing.kind === "high" && swing.price === 112), "fixture should print a swing high at 112");
  assert(swings.some((swing) => swing.kind === "low" && swing.price === 90), "fixture should print a swing low at 90");
  const breaks = detectStructureBreaks(structureCandles, swings);
  assert(breaks.some((item) => item.kind === "BOS" && item.direction === "bullish" && item.swingPrice === 112), "bullish BOS should break the 112 swing high");
  assert(breaks.some((item) => item.kind === "CHoCH" && item.direction === "bearish"), "bearish CHoCH should print after the bullish structure fails");
  const blocks = detectOrderBlocks(structureCandles, breaks);
  assert(blocks.some((block) => block.direction === "bullish" && block.high === 102.4 && block.low === 99.2), "bullish order block should be the last bearish candle before BOS");
  const blockKeys = blocks.map((block) => `${block.time}-${block.direction}-${block.high}-${block.low}`);
  assert(new Set(blockKeys).size === blockKeys.length, "order blocks must be unique");
  const gaps = detectFairValueGaps(structureCandles);
  assert(gaps.some((gap) => gap.direction === "bullish" && gap.low === 114 && gap.high === 116), "bullish FVG should span the 3-candle imbalance");
  const sweeps = detectLiquiditySweeps(structureCandles, swings);
  assert(sweeps.some((sweep) => sweep.side === "buy_side" && sweep.wickPrice === 121.5 && sweep.close === 118.4), "wick above swing high that closes back inside is a liquidity sweep");

  const snapshot = analyzeMarketStructure({
    symbol: "BTC_USDT",
    timeframe: "1h",
    candles: structureCandles,
    fetchedAt: "2026-12-27T00:00:00.000Z",
    source: "Inferred from closed MEXC Futures 1h klines",
    nowSec: structureCandles[structureCandles.length - 1].time + 3600,
  });
  assert(snapshot.stamp.kind === "inferred", "market structure must be labeled inferred");
  assert(snapshot.breaks.length > 0 && snapshot.support.length > 0 && snapshot.resistance.length > 0, "structure snapshot should include breaks and S/R");
  assert(snapshot.fairValueGaps.length > 0 && snapshot.liquiditySweeps.length > 0, "structure snapshot should include FVGs and sweeps");

  const win = fakeHistory({ id: "WIN-1", symbol: "WIN_USDT", status: "TP3_HIT", result: "WIN" });
  const loss = fakeHistory({ id: "LOSS-1", symbol: "LOSS_USDT", status: "SL_HIT", result: "LOSS", direction: "SHORT" });
  const open = fakeHistory({ id: "OPEN-1", symbol: "OPEN_USDT", status: "ACTIVE" });
  const cancelled = fakeHistory({ id: "CXL-1", symbol: "CXL_USDT", status: "CANCELLED" });
  const unique = uniqueSignalsById([win, win, loss, open, cancelled]);
  assert(unique.length === 4, "duplicate signal ids must be counted once");
  const report = buildPerformanceReport([win, win, loss, open, cancelled], 0);
  assert(report.totalSignals === 4, "performance total must ignore duplicate ids");
  assert(report.closedTrades === 2, "closed trades are WIN+LOSS only");
  assert(report.winRate === 0.5, `win rate must be closed WIN / closed trades, got ${report.winRate}`);
  assert(clampLeverage(50) === 20, "leverage remains capped at 20x");
  const sized = positionSize({ equity: 1000, riskPct: 1, entry: 100, sl: 98, leverage: 20 });
  const sizedAgain = positionSize({ equity: 1000, riskPct: 1, entry: 100, sl: 98, leverage: 20 });
  assert(sized.qty === sizedAgain.qty, "position size must not change unless the inputs change");

  const badSymbol = await read(await getHeatmap(new Request("http://local/api/intel/liquidation-heatmap?symbol=bad")));
  assert(badSymbol.status === 400 && badSymbol.json.heatmap == null, "invalid heatmap symbol must fail closed");

  const liveHeat = await read(await getHeatmap(new Request("http://local/api/intel/liquidation-heatmap?symbol=BTC_USDT")));
  if (liveHeat.status === 200) {
    const payload = liveHeat.json.heatmap as { stamp?: { kind?: string; source?: string }; lastPrice?: number; modelLabel?: string };
    assert(payload?.stamp?.kind === "inferred", "live heatmap must stay labeled estimated");
    assert(String(payload?.modelLabel || "").includes("Estimated from live MEXC OI"), "live heatmap label missing");
    assert((payload?.lastPrice ?? 0) > 0, "live heatmap last price must be a real MEXC print");
  } else {
    assert(liveHeat.status === 503 && liveHeat.json.heatmap == null, "heatmap failure must not invent zones");
  }

  const liveDelta = await read(await getVolumeDelta(new Request("http://local/api/intel/volume-delta?symbol=BTC_USDT")));
  if (liveDelta.status === 200) {
    const payload = liveDelta.json.volumeDelta as { stamp?: { kind?: string }; dealCount?: number; pressure?: string };
    assert(payload?.stamp?.kind === "exchange", "live volume delta must label MEXC deals as exchange data");
    assert((payload?.dealCount ?? 0) > 0, "live volume delta must use real deals");
    assert(["Aggressive Buying", "Aggressive Selling", "Balanced"].includes(String(payload?.pressure)), "pressure label missing");
  } else {
    assert(liveDelta.status === 503 && liveDelta.json.volumeDelta == null, "volume delta failure must not invent flow");
  }

  const liveStructure = await read(await getStructure(new Request("http://local/api/intel/market-structure?symbol=BTC_USDT&tf=1h")));
  if (liveStructure.status === 200) {
    const payload = liveStructure.json.structure as { stamp?: { kind?: string }; lastClose?: number };
    assert(payload?.stamp?.kind === "inferred", "live structure must be labeled inferred");
    assert((payload?.lastClose ?? 0) > 0, "structure last close must come from real candles");
  } else {
    assert(liveStructure.status === 503 && liveStructure.json.structure == null, "structure failure must not invent candles");
  }

  console.log("test-intel-modules: ok", {
    heatmapBins: heatmap.bins.length,
    structureBreaks: snapshot.breaks.length,
    liveHeat: liveHeat.status,
    liveDelta: liveDelta.status,
    liveStructure: liveStructure.status,
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
