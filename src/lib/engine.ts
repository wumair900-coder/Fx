import {
  CONFLUENCE_WEIGHTS,
  DEFAULT_LEVERAGE,
  MAX_SPREAD_PCT,
  MIN_24H_VOLUME_USDT,
  MIN_CONFLUENCE_SCORE,
  MIN_ORDERBOOK_DEPTH_USDT,
} from "../config/trading";
import { entryFilterReason, leverageForNewSignal, sizeSignalLevels } from "./signalRisk";
import {
  adx,
  atr,
  bollingerBands,
  crossedDown,
  crossedUp,
  ema,
  lastFinite,
  macd,
  roc,
  rsi,
  sma,
  stochasticRsi,
  supertrend,
  supportResistance,
  swingFibonacci,
  volumeProfile,
  vwap,
} from "./indicators";
import type { OrderBookSnapshot, WhaleFlow } from "./mexc";
import type {
  Candle,
  ContractDetail,
  DataSource,
  Direction,
  DisplaySignalStatus,
  Signal,
  SignalGrade,
  Ticker,
  Timeframe,
  TrendDirection,
} from "./types";
import { EXPECTED_DURATION, TIMEFRAME_SECONDS } from "./types";

export type FactorBreakdown = {
  momentum: number;
  trend: number;
  volume: number;
  volatility: number;
  liquidity: number;
  whaleFlow: number;
  higherTimeframe: number;
};

function roundTo(value: number, scale: number) {
  const digits = Math.max(0, Math.min(10, scale));
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function pctMove(from: number, to: number) {
  if (!from) return 0;
  return ((to - from) / from) * 100;
}

export type ScannerRules = {
  minVolume24hUsdt: number;
  maxSpreadPct: number;
  minDepthUsdt: number;
  minScore: number;
  weights: FactorBreakdown;
};

export function defaultScannerRules(): ScannerRules {
  return {
    minVolume24hUsdt: MIN_24H_VOLUME_USDT,
    maxSpreadPct: MAX_SPREAD_PCT,
    minDepthUsdt: MIN_ORDERBOOK_DEPTH_USDT,
    minScore: MIN_CONFLUENCE_SCORE,
    weights: { ...CONFLUENCE_WEIGHTS },
  };
}

export function closedCandles(candles: Candle[], timeframe: Timeframe, nowSec = Date.now() / 1000): Candle[] {
  if (!candles.length) return [];
  const last = candles[candles.length - 1];
  const closesAt = last.time + TIMEFRAME_SECONDS[timeframe];
  if (nowSec < closesAt) return candles.slice(0, -1);
  return candles;
}

function clampScore(value: number) {
  return Math.max(0, Math.min(100, value));
}

export function gradeForScore(score: number): SignalGrade | null {
  if (score >= 85) return "A+";
  if (score >= MIN_CONFLUENCE_SCORE) return "A";
  return null;
}

export function levelsFromAtr(
  direction: Direction,
  entry: number,
  atrNow: number,
  scale: number,
  structure?: { support?: number; resistance?: number },
) {
  const sized = sizeSignalLevels({
    direction,
    entry,
    atr: atrNow,
    scale,
    support: structure?.support,
    resistance: structure?.resistance,
  });
  if ("reject" in sized) {
    return { sl: Number.NaN, tp1: Number.NaN, tp2: Number.NaN, tp3: Number.NaN, risk: Number.NaN, reject: sized.reject };
  }
  return sized;
}

function higherTimeframeTrend(candles: Candle[], asOfSec = Date.now() / 1000): Direction | null {
  const closed = closedCandles(candles, "4h", asOfSec);
  if (closed.length < 60) return null;
  const closes = closed.map((c) => c.close);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const i = closed.length - 1;
  if (![ema20[i], ema50[i], closes[i]].every(Number.isFinite)) return null;
  if (ema20[i] > ema50[i] && closes[i] > ema50[i]) return "LONG";
  if (ema20[i] < ema50[i] && closes[i] < ema50[i]) return "SHORT";
  return null;
}

function scoreDirection(input: {
  direction: Direction;
  candles: Candle[];
  price: number;
  rsiNow: number;
  macdNow: number;
  macdSig: number;
  histNow: number;
  rocNow: number;
  macdLine: number[];
  macdSignal: number[];
  ema20: number;
  ema50: number;
  ema200: number;
  adxNow: number;
  volumeRatio: number;
  atrNow: number;
  book: OrderBookSnapshot | null;
  whales: WhaleFlow | null;
  htf: Direction | null;
  rules: ScannerRules;
  historical: boolean;
}): { score: number; factors: FactorBreakdown; reasons: string[]; tags: string[] } | null {
  const long = input.direction === "LONG";
  if (input.htf !== input.direction) return null;

  const reasons: string[] = [];
  const tags: string[] = [];

  let momentum = 20;
  if (long ? input.rsiNow >= 52 && input.rsiNow <= 70 : input.rsiNow <= 48 && input.rsiNow >= 30) momentum += 30;
  if (long ? input.histNow > 0 && input.macdNow >= input.macdSig : input.histNow < 0 && input.macdNow <= input.macdSig) momentum += 25;
  if (long ? crossedUp(input.macdLine, input.macdSignal, 3) : crossedDown(input.macdLine, input.macdSignal, 3)) momentum += 10;
  if (long ? input.rocNow > 0 : input.rocNow < 0) momentum += 15;
  momentum = clampScore(momentum);
  reasons.push(
    `Momentum RSI ${input.rsiNow.toFixed(1)}, MACD hist ${input.histNow.toFixed(4)}, ROC ${input.rocNow.toFixed(2)}%`,
  );

  let trend = 15;
  const aligned = long
    ? input.ema20 > input.ema50 && input.ema50 > input.ema200 && input.price > input.ema20
    : input.ema20 < input.ema50 && input.ema50 < input.ema200 && input.price < input.ema20;
  if (aligned) trend += 50;
  else if (long ? input.ema20 > input.ema50 && input.price > input.ema50 : input.ema20 < input.ema50 && input.price < input.ema50) trend += 25;
  if (input.adxNow >= 20) trend += 25;
  else if (input.adxNow >= 15) trend += 10;
  trend = clampScore(trend);
  reasons.push(`Trend EMA 20/50/200 ${aligned ? "aligned" : "partial"} with ADX ${input.adxNow.toFixed(1)}`);

  let volume = 25;
  if (input.volumeRatio >= 1.5) volume = 100;
  else if (input.volumeRatio >= 1.2) volume = 80;
  else if (input.volumeRatio >= 1) volume = 60;
  reasons.push(`Volume ${input.volumeRatio.toFixed(2)}× the 20-candle average`);
  if (input.volumeRatio >= 1.25) tags.push("Volume Surge");

  const lookback = input.candles.slice(-21, -1);
  const recentHigh = Math.max(...lookback.map((c) => c.high));
  const recentLow = Math.min(...lookback.map((c) => c.low));
  const breakout = long ? input.price > recentHigh : input.price < recentLow;
  const atrPct = (input.atrNow / input.price) * 100;
  let volatility = 30;
  if (atrPct >= 0.25 && atrPct <= 6) volatility += 30;
  if (breakout) volatility += 40;
  volatility = clampScore(volatility);
  reasons.push(
    breakout
      ? `ATR ${atrPct.toFixed(2)}% with a ${long ? "breakout above the recent high" : "breakdown below the recent low"}`
      : `ATR ${atrPct.toFixed(2)}% without a fresh range break`,
  );

  let liquidity = 0;
  if (!input.historical && input.book) {
    liquidity = 20;
    if (input.book.depthUsdt >= input.rules.minDepthUsdt) liquidity += 40;
    if (input.book.spreadPct <= input.rules.maxSpreadPct) liquidity += 40;
    liquidity = clampScore(liquidity);
    reasons.push(`Liquidity depth $${Math.round(input.book.depthUsdt).toLocaleString("en-US")} and spread ${input.book.spreadPct.toFixed(3)}%`);
  } else {
    reasons.push("Historical order book depth is unavailable, so liquidity is excluded from this score");
  }

  let whaleFlow = 0;
  if (!input.historical && input.whales) {
    const whaleAligned = long ? input.whales.netNotional > 0 : input.whales.netNotional < 0;
    const largeAligned = long
      ? input.whales.largeBuyNotional > input.whales.largeSellNotional
      : input.whales.largeSellNotional > input.whales.largeBuyNotional;
    whaleFlow = 25;
    if (whaleAligned) whaleFlow += 40;
    if (largeAligned) whaleFlow += 25;
    if (input.whales.largeDealRatio >= 0.08) whaleFlow += 10;
    whaleFlow = clampScore(whaleFlow);
    reasons.push(
      `Whale flow net $${Math.round(input.whales.netNotional).toLocaleString("en-US")} with large-deal ratio ${(input.whales.largeDealRatio * 100).toFixed(1)}%`,
    );
    if (whaleAligned && largeAligned) tags.push(long ? "Whale Buy" : "Whale Sell");
  } else {
    reasons.push("Historical deal flow is unavailable, so whale flow is excluded from this score");
  }

  const higherTimeframe = input.htf === input.direction ? 100 : 0;
  reasons.push(`4h closed-candle trend matches ${input.direction}`);

  const factors: FactorBreakdown = {
    momentum,
    trend,
    volume,
    volatility,
    liquidity,
    whaleFlow,
    higherTimeframe,
  };
  const weights = input.rules.weights;
  const weightTotal = input.historical
    ? weights.momentum + weights.trend + weights.volume + weights.volatility + weights.higherTimeframe
    : weights.momentum + weights.trend + weights.volume + weights.volatility + weights.liquidity + weights.whaleFlow + weights.higherTimeframe;
  const score = Math.round(
    (factors.momentum * weights.momentum +
      factors.trend * weights.trend +
      factors.volume * weights.volume +
      factors.volatility * weights.volatility +
      (input.historical ? 0 : factors.liquidity * weights.liquidity) +
      (input.historical ? 0 : factors.whaleFlow * weights.whaleFlow) +
      factors.higherTimeframe * weights.higherTimeframe) /
      (weightTotal || 100),
  );
  return { score: clampScore(score), factors, reasons, tags };
}

export function analyzeCandles(input: {
  symbol: string;
  displayName: string;
  candles: Candle[];
  higherTimeframeCandles: Candle[];
  ticker: Ticker;
  detail: ContractDetail;
  timeframe: Timeframe;
  source: DataSource;
  book?: OrderBookSnapshot | null;
  whales?: WhaleFlow | null;
  rules?: ScannerRules;
  historicalBacktest?: boolean;
  asOfSec?: number;
  relaxed?: boolean;
  debug?: (reason: string) => void;
}): Signal | null {
  const fail = (reason: string) => {
    input.debug?.(reason);
    return null;
  };
  const rules = input.rules ?? defaultScannerRules();
  const historical = Boolean(input.historicalBacktest);
  const asOfSec = input.asOfSec ?? Date.now() / 1000;
  const closed = closedCandles(input.candles, input.timeframe, asOfSec);
  if (closed.length < 210) return fail(`candles:${closed.length}`);
  if ((input.ticker.amount24 || 0) < rules.minVolume24hUsdt) return fail("volume");
  if (!historical) {
    if (!input.book || !input.whales) return fail("microstructure");
    if (input.book.spreadPct > rules.maxSpreadPct) return fail(`spread:${input.book.spreadPct.toFixed(3)}`);
    if (input.book.depthUsdt < rules.minDepthUsdt) return fail(`depth:${Math.round(input.book.depthUsdt)}`);
  }

  const closes = closed.map((c) => c.close);
  const volumes = closed.map((c) => c.volume);
  const ema9 = ema(closes, 9);
  const ema20 = ema(closes, 20);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const macdSet = macd(closes, 12, 26, 9);
  const atr14 = atr(closed, 14);
  const adx14 = adx(closed, 14);
  const roc10 = roc(closes, 10);
  const volSma = sma(volumes, 20);
  const vwapValues = vwap(closed);
  const bands = bollingerBands(closes, 20, 2);
  const stoch = stochasticRsi(closes);
  const st = supertrend(closed);
  const fib = swingFibonacci(closed, 50);
  const sr = supportResistance(closed, 40);
  const profile = volumeProfile(closed.slice(-80), 24);
  const i = closed.length - 1;
  const price = input.ticker.lastPrice || closed[i].close;
  const needed = [ema20[i], ema50[i], ema200[i], rsi14[i], macdSet.line[i], macdSet.signal[i], macdSet.hist[i], atr14[i], adx14[i], roc10[i], price];
  if (!needed.every(Number.isFinite) || atr14[i] <= 0 || price <= 0) return fail("indicators");

  const htf = higherTimeframeTrend(input.higherTimeframeCandles, asOfSec);
  if (!htf) return fail("htf-flat");

  const volumeRatio = volSma[i] > 0 ? volumes[i] / volSma[i] : 1;
  const shared = {
    candles: closed,
    price,
    rsiNow: rsi14[i],
    macdNow: macdSet.line[i],
    macdSig: macdSet.signal[i],
    histNow: macdSet.hist[i],
    rocNow: roc10[i],
    macdLine: macdSet.line,
    macdSignal: macdSet.signal,
    ema20: ema20[i],
    ema50: ema50[i],
    ema200: ema200[i],
    adxNow: adx14[i],
    volumeRatio,
    atrNow: atr14[i],
    book: input.book ?? null,
    whales: input.whales ?? null,
    htf,
    rules,
    historical,
  };
  const longEval = scoreDirection({ ...shared, direction: "LONG" });
  const shortEval = scoreDirection({ ...shared, direction: "SHORT" });
  const chosen =
    longEval && (!shortEval || longEval.score >= shortEval.score)
      ? { direction: "LONG" as const, eval: longEval }
      : shortEval
        ? { direction: "SHORT" as const, eval: shortEval }
        : null;
  if (!chosen) return fail(htf === "LONG" ? "against-4h-short" : "against-4h-long");
  const filterReason = entryFilterReason({
    direction: chosen.direction,
    rsi: rsi14[i],
    volumeRatio,
    htf,
  });
  if (filterReason) return fail(filterReason);
  const grade = chosen.eval.score >= 85 ? "A+" : chosen.eval.score >= rules.minScore ? "A" : null;
  if (!grade) return fail(`score:${chosen.eval.score}`);

  const scale = input.detail.priceScale ?? 4;
  const entry = roundTo(price, scale);
  const levels = levelsFromAtr(chosen.direction, entry, atr14[i], scale, {
    support: sr.support,
    resistance: sr.resistance,
  });
  if ("reject" in levels && levels.reject) return fail(levels.reject);
  if (chosen.direction === "LONG" && !(levels.sl < entry && levels.tp1 > entry && levels.tp2 > levels.tp1 && levels.tp3 > levels.tp2)) {
    return fail("levels");
  }
  if (chosen.direction === "SHORT" && !(levels.sl > entry && levels.tp1 < entry && levels.tp2 < levels.tp1 && levels.tp3 < levels.tp2)) {
    return fail("levels");
  }

  const tags = [...chosen.eval.tags];
  if ((input.ticker.amount24 || 0) >= MIN_24H_VOLUME_USDT) tags.push("High Volume");
  if (Math.abs(input.ticker.riseFallRate || 0) >= 0.025) tags.push("Fast Mover");

  const extraReasons = [...chosen.eval.reasons];
  if (Number.isFinite(ema9[i]) && Number.isFinite(ema21[i])) {
    extraReasons.push(`EMA 9/21 ${ema9[i] > ema21[i] ? "bullish stack" : "bearish stack"} (${ema9[i].toFixed(4)} / ${ema21[i].toFixed(4)})`);
  }
  if (Number.isFinite(vwapValues[i])) {
    extraReasons.push(`VWAP ${vwapValues[i].toFixed(4)}; price is ${price >= vwapValues[i] ? "above" : "below"} session VWAP`);
  }
  if (Number.isFinite(bands.upper[i]) && Number.isFinite(bands.lower[i])) {
    extraReasons.push(`Bollinger Bands ${bands.lower[i].toFixed(4)} – ${bands.upper[i].toFixed(4)}`);
  }
  if (Number.isFinite(stoch.k[i])) {
    extraReasons.push(`Stochastic RSI K ${stoch.k[i].toFixed(1)}${Number.isFinite(stoch.d[i]) ? ` / D ${stoch.d[i].toFixed(1)}` : ""}`);
  }
  if (Number.isFinite(st.line[i])) {
    extraReasons.push(`Supertrend ${st.direction[i] === 1 ? "bullish" : "bearish"} at ${st.line[i].toFixed(4)}`);
  }
  if (Number.isFinite(sr.support) && Number.isFinite(sr.resistance)) {
    extraReasons.push(`Support ${sr.support.toFixed(4)} / resistance ${sr.resistance.toFixed(4)}`);
  }
  if (Number.isFinite(fib.fib618)) {
    extraReasons.push(`Fibonacci 38.2% ${fib.fib382.toFixed(4)}, 50% ${fib.fib500.toFixed(4)}, 61.8% ${fib.fib618.toFixed(4)}`);
  }
  if (Number.isFinite(profile.poc)) {
    extraReasons.push(`Volume profile POC ${profile.poc.toFixed(4)}`);
  }

  const atrPct = (atr14[i] / price) * 100;
  const atrLev = recommendedLeverage(atrPct, input.detail.maxLeverage || 1);
  const sizedLeverage = leverageForNewSignal({
    direction: chosen.direction,
    entry,
    sl: levels.sl,
    maxLeverage: input.detail.maxLeverage || 1,
    atrCap: atrLev,
  });
  if ("reject" in sizedLeverage) {
    if (!historical) {
      console.log(
        JSON.stringify({
          ts: new Date().toISOString(),
          scope: "engine",
          event: "signal_rejected",
          reason: sizedLeverage.reject,
          symbol: input.symbol,
          timeframe: input.timeframe,
        }),
      );
    }
    return fail(sizedLeverage.reject);
  }
  const recLev = sizedLeverage.leverage;
  const trendDirection = trendFromEmas(price, ema9[i] || ema20[i], ema21[i] || ema50[i], ema50[i]);
  const analysis = extraReasons.join(". ");

  return {
    id: `${input.symbol}-${input.timeframe}-${chosen.direction}-${closed[i].time}`,
    symbol: input.symbol,
    displayName: input.displayName,
    direction: chosen.direction,
    timeframe: input.timeframe,
    entry,
    entryLow: entry,
    entryHigh: entry,
    tp1: levels.tp1,
    tp2: levels.tp2,
    tp3: levels.tp3,
    sl: levels.sl,
    tp1Pct: pctMove(entry, levels.tp1),
    tp2Pct: pctMove(entry, levels.tp2),
    tp3Pct: pctMove(entry, levels.tp3),
    slPct: Math.abs(pctMove(entry, levels.sl)),
    rr: 2,
    riskReward: "1:1 / 1:2 / 1:3",
    confidence: chosen.eval.score,
    grade,
    confluence: chosen.eval.score,
    score: chosen.eval.score,
    leverage: recLev,
    leverageMin: sizedLeverage.leverageMin,
    leverageMax: Math.max(1, input.detail.maxLeverage || 1),
    reasons: extraReasons,
    tags: [...new Set(tags)],
    factorBreakdown: chosen.eval.factors,
    recommendedLeverage: recLev,
    expectedDuration: EXPECTED_DURATION[input.timeframe],
    trendDirection,
    analysis,
    displayStatus: "ACTIVE",
    indicators: {
      ema9: Number.isFinite(ema9[i]) ? ema9[i] : ema20[i],
      ema21: Number.isFinite(ema21[i]) ? ema21[i] : ema50[i],
      ema50: ema50[i],
      ema200: ema200[i],
      rsi14: rsi14[i],
      macd: macdSet.line[i],
      macdSignal: macdSet.signal[i],
      macdHist: macdSet.hist[i],
      atr14: atr14[i],
      volumeRatio,
      adx14: adx14[i],
      vwap: vwapValues[i],
      bbUpper: bands.upper[i],
      bbMiddle: bands.middle[i],
      bbLower: bands.lower[i],
      stochRsiK: stoch.k[i],
      stochRsiD: stoch.d[i],
      supertrend: st.line[i],
      supertrendDir: st.direction[i],
      fib236: fib.fib236,
      fib382: fib.fib382,
      fib500: fib.fib500,
      fib618: fib.fib618,
      fib786: fib.fib786,
      support: sr.support,
      resistance: sr.resistance,
      volumePoc: profile.poc,
    },
    lastPrice: price,
    currentPrice: price,
    fundingRate: input.ticker.fundingRate || 0,
    change24h: input.ticker.riseFallRate,
    priceScale: scale,
    timestamp: new Date().toISOString(),
    candleTime: closed[i].time,
    source: input.source,
    status: "ACTIVE",
    pnlPercent: 0,
  };
}

export function recommendedLeverage(atrPct: number, maxLeverage: number) {
  const cap = Math.max(1, Math.floor(maxLeverage || 1));
  if (atrPct >= 5) return Math.min(3, cap);
  if (atrPct >= 3) return Math.min(5, cap);
  if (atrPct >= 1.5) return Math.min(10, cap);
  if (atrPct >= 0.8) return Math.min(15, cap);
  return Math.min(DEFAULT_LEVERAGE, cap);
}

export function trendFromEmas(price: number, ema9: number, ema21: number, ema50: number): TrendDirection {
  if (ema9 > ema21 && ema21 > ema50 && price > ema50) return "BULLISH";
  if (ema9 < ema21 && ema21 < ema50 && price < ema50) return "BEARISH";
  return "NEUTRAL";
}

export function displaySignalStatus(status: string | null | undefined): DisplaySignalStatus {
  const value = String(status || "ACTIVE");
  if (["TP1_HIT", "TP2_HIT", "TP3_HIT", "TP_HIT", "TP1 Hit", "TP2 Hit", "TP3 Hit", "TP Hit"].includes(value)) return "TP HIT";
  if (value === "SL_HIT" || value === "SL Hit") return "SL HIT";
  if (["CLOSED", "TIME_CLOSE", "CANCELLED", "Closed", "Time Close", "15m Time Close"].includes(value)) return "CANCELLED";
  return "ACTIVE";
}

export function lastIndicatorSnapshot(candles: Candle[]) {
  const closes = candles.map((c) => c.close);
  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const macdSet = macd(closes);
  const atr14 = atr(candles, 14);
  const adx14 = adx(candles, 14);
  const vwapValues = vwap(candles);
  const bands = bollingerBands(closes, 20, 2);
  const stoch = stochasticRsi(closes);
  const st = supertrend(candles);
  const fib = swingFibonacci(candles, 50);
  const sr = supportResistance(candles, 40);
  const profile = volumeProfile(candles.slice(-80), 24);
  return {
    close: lastFinite(closes),
    ema9: lastFinite(ema9),
    ema21: lastFinite(ema21),
    ema50: lastFinite(ema50),
    ema200: lastFinite(ema200),
    rsi14: lastFinite(rsi14),
    macd: lastFinite(macdSet.line),
    macdSignal: lastFinite(macdSet.signal),
    macdHist: lastFinite(macdSet.hist),
    atr14: lastFinite(atr14),
    adx14: lastFinite(adx14),
    vwap: lastFinite(vwapValues),
    bbUpper: lastFinite(bands.upper),
    bbMiddle: lastFinite(bands.middle),
    bbLower: lastFinite(bands.lower),
    stochRsiK: lastFinite(stoch.k),
    stochRsiD: lastFinite(stoch.d),
    supertrend: lastFinite(st.line),
    supertrendDir: st.direction[st.direction.length - 1] ?? 1,
    fib236: fib.fib236,
    fib382: fib.fib382,
    fib500: fib.fib500,
    fib618: fib.fib618,
    fib786: fib.fib786,
    support: sr.support,
    resistance: sr.resistance,
    volumePoc: profile.poc,
    series: {
      ema9,
      ema21,
      ema50,
      ema200,
      vwap: vwapValues,
      bbUpper: bands.upper,
      bbMiddle: bands.middle,
      bbLower: bands.lower,
      supertrend: st.line,
      supertrendDir: st.direction,
    },
    fib,
    supportResistance: sr,
  };
}
