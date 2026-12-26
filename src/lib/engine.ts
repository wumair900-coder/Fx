import { DEFAULT_LEVERAGE } from "../config/trading";
import { atr, crossedDown, crossedUp, ema, lastFinite, macd, rsi, sma } from "./indicators";
import type { Candle, ContractDetail, DataSource, Direction, Signal, SignalGrade, Ticker, Timeframe } from "./types";
import { TIMEFRAME_SECONDS } from "./types";

function roundTo(value: number, scale: number) {
  const digits = Math.max(0, Math.min(10, scale));
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

function pctMove(from: number, to: number) {
  if (!from) return 0;
  return ((to - from) / from) * 100;
}

function closedCandles(candles: Candle[], timeframe: Timeframe): Candle[] {
  if (candles.length < 2) return candles;
  const last = candles[candles.length - 1];
  const closesAt = last.time + TIMEFRAME_SECONDS[timeframe];
  if (Date.now() / 1000 < closesAt) return candles.slice(0, -1);
  return candles;
}

function leverageRange(slPct: number, maxLeverage: number) {
  let min = 1;
  let max = 2;
  if (slPct <= 0.8) {
    min = 4;
    max = 8;
  } else if (slPct <= 1.5) {
    min = 3;
    max = 6;
  } else if (slPct <= 2.5) {
    min = 2;
    max = 4;
  } else if (slPct <= 4) {
    min = 2;
    max = 3;
  }
  const cap = Math.max(1, Math.min(8, maxLeverage || 8));
  return { min: Math.min(min, cap), max: Math.min(max, cap) };
}

function slope(values: number[], index: number, lookback = 5) {
  const prev = values[index - lookback];
  const now = values[index];
  if (!Number.isFinite(prev) || !Number.isFinite(now) || prev === 0) return 0;
  return (now - prev) / Math.abs(prev);
}

function swingLow(candles: Candle[], lookback: number) {
  const slice = candles.slice(-lookback);
  return Math.min(...slice.map((c) => c.low));
}

function swingHigh(candles: Candle[], lookback: number) {
  const slice = candles.slice(-lookback);
  return Math.max(...slice.map((c) => c.high));
}

function wickNoise(candles: Candle[], lookback = 12) {
  const slice = candles.slice(-lookback);
  if (!slice.length) return 1;
  const ratios = slice.map((c) => {
    const range = c.high - c.low;
    if (range <= 0) return 1;
    const body = Math.abs(c.close - c.open);
    return 1 - body / range;
  });
  return ratios.reduce((a, b) => a + b, 0) / ratios.length;
}

function gradeFor(score: number): SignalGrade | null {
  if (score >= 86) return "A+";
  if (score >= 76) return "A";
  if (score >= 60) return "B+";
  return null;
}

export function analyzeCandles(input: {
  symbol: string;
  displayName: string;
  candles: Candle[];
  ticker: Ticker;
  detail: ContractDetail;
  timeframe: Timeframe;
  source: DataSource;
  relaxed?: boolean;
  debug?: (reason: string) => void;
}): Signal | null {
  const fail = (reason: string) => {
    input.debug?.(reason);
    return null;
  };
  const closed = closedCandles(input.candles, input.timeframe);
  if (closed.length < 210) return fail(`candles:${closed.length}`);
  const minVolume = input.relaxed ? 2_000_000 : 5_000_000;
  if ((input.ticker.amount24 || 0) < minVolume) return fail("volume");
  const move = Math.abs(input.ticker.riseFallRate || 0);
  const dayRange =
    input.ticker.lastPrice > 0
      ? ((input.ticker.high24Price - input.ticker.lower24Price) / input.ticker.lastPrice) * 100
      : 0;
  if (!input.relaxed && move < 0.015 && dayRange < 2.4) return fail("slow");
  if (input.relaxed && move < 0.008 && dayRange < 1.4) return fail("flat");

  const closes = closed.map((c) => c.close);
  const volumes = closed.map((c) => c.volume);
  const ema20 = ema(closes, 20);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  const rsi14 = rsi(closes, 14);
  const macdSet = macd(closes, 12, 26, 9);
  const atr14 = atr(closed, 14);
  const volSma = sma(volumes, 20);

  const i = closed.length - 1;
  const price = input.ticker.lastPrice || closed[i].close;
  const e20 = ema20[i];
  const e50 = ema50[i];
  const e200 = ema200[i];
  const rsiNow = rsi14[i];
  const macdNow = macdSet.line[i];
  const macdSig = macdSet.signal[i];
  const histNow = macdSet.hist[i];
  const histPrev = macdSet.hist[i - 1];
  const atrNow = atr14[i];
  const volNow = volumes[i];
  const volAvg = volSma[i];
  const volumeRatio = volAvg > 0 ? volNow / volAvg : 1;
  const slope20 = slope(ema20, i);
  const slope50 = slope(ema50, i);
  const slope200 = slope(ema200, i, 8);

  if (![e20, e50, e200, rsiNow, macdNow, macdSig, histNow, atrNow].every(Number.isFinite) || atrNow <= 0 || price <= 0) {
    return fail("indicators");
  }

  const atrPct = (atrNow / price) * 100;
  const emaGap = Math.abs(e20 - e50) / price;
  const noisy = wickNoise(closed) > (input.relaxed ? 0.74 : 0.68);
  const ranging = emaGap < 0.0022 && Math.abs(slope20) < 0.0012 && Math.abs(slope50) < 0.0009;
  if (noisy || ranging || atrPct < 0.15 || atrPct > 9) {
    return fail(noisy ? "noisy" : ranging ? "ranging" : `atr:${atrPct.toFixed(2)}`);
  }

  const longReasons: string[] = [];
  const shortReasons: string[] = [];
  let longScore = 0;
  let shortScore = 0;
  let longPillars = 0;
  let shortPillars = 0;

  const bullTrend = e20 > e50 && price > e50 && price > e200 && slope20 > 0;
  const bearTrend = e20 < e50 && price < e50 && price < e200 && slope20 < 0;
  if (bullTrend) {
    longScore += e50 > e200 && slope50 >= 0 ? 28 : 20;
    longPillars += 1;
    longReasons.push(
      e50 > e200
        ? "EMA 20/50/200 bullish alignment with rising slopes"
        : "EMA 20/50 bullish stack with price holding above EMA 200",
    );
  }
  if (bearTrend) {
    shortScore += e50 < e200 && slope50 <= 0 ? 28 : 20;
    shortPillars += 1;
    shortReasons.push(
      e50 < e200
        ? "EMA 20/50/200 bearish alignment with falling slopes"
        : "EMA 20/50 bearish stack with price holding below EMA 200",
    );
  }
  if (slope200 > 0 && price > e200) {
    longScore += 6;
    longReasons.push("EMA 200 slope is rising");
  }
  if (slope200 < 0 && price < e200) {
    shortScore += 6;
    shortReasons.push("EMA 200 slope is falling");
  }

  const longMomentum = rsiNow >= 48 && rsiNow <= 66 && histNow > 0 && macdNow >= macdSig;
  const shortMomentum = rsiNow <= 52 && rsiNow >= 34 && histNow < 0 && macdNow <= macdSig;
  if (rsiNow > 72) {
    longScore -= 18;
  } else if (longMomentum) {
    longScore += 22;
    longPillars += 1;
    longReasons.push(`RSI ${rsiNow.toFixed(1)} is in the long momentum zone with MACD confirmation`);
  } else if (rsiNow >= 45 && rsiNow < 48 && histNow > histPrev && histNow > 0) {
    longScore += 10;
    longReasons.push("MACD histogram is turning up from a constructive RSI base");
  }
  if (rsiNow < 28) {
    shortScore -= 18;
  } else if (shortMomentum) {
    shortScore += 22;
    shortPillars += 1;
    shortReasons.push(`RSI ${rsiNow.toFixed(1)} is in the short momentum zone with MACD confirmation`);
  } else if (rsiNow <= 55 && rsiNow > 52 && histNow < histPrev && histNow < 0) {
    shortScore += 10;
    shortReasons.push("MACD histogram is turning down from a constructive RSI base");
  }
  if (crossedUp(macdSet.line, macdSet.signal, 3) && rsiNow < 70) {
    longScore += 8;
    longReasons.push("MACD bullish cross in the last three closes");
  }
  if (crossedDown(macdSet.line, macdSet.signal, 3) && rsiNow > 30) {
    shortScore += 8;
    shortReasons.push("MACD bearish cross in the last three closes");
  }

  const recentVol = (volumes[i] + volumes[i - 1] + volumes[i - 2]) / 3;
  const recentRatio = volAvg > 0 ? recentVol / volAvg : 1;
  if (volumeRatio >= 1.15 || recentRatio >= 1.08) {
    const shown = Math.max(volumeRatio, recentRatio);
    if (closed[i].close >= closed[i].open || price > e20) {
      longScore += shown >= 1.5 ? 16 : 10;
      longPillars += 1;
      longReasons.push(`Volume confirmation ${shown.toFixed(2)}× the 20-period average`);
    }
    if (closed[i].close <= closed[i].open || price < e20) {
      shortScore += shown >= 1.5 ? 16 : 10;
      shortPillars += 1;
      shortReasons.push(`Volume confirmation ${shown.toFixed(2)}× the 20-period average`);
    }
  }

  const funding = input.ticker.fundingRate || 0;
  if (funding <= -0.0001) {
    longScore += 4;
    longReasons.push("Negative funding rate favors long positioning");
  } else if (funding >= 0.0003) {
    shortScore += 4;
    shortReasons.push("Elevated positive funding rate favors short positioning");
  }

  const minPillars = 2;
  const direction: Direction | null =
    longScore >= shortScore + 6 && longPillars >= minPillars
      ? "LONG"
      : shortScore >= longScore + 6 && shortPillars >= minPillars
        ? "SHORT"
        : null;
  if (!direction) return fail(`score L${longScore}/${longPillars} S${shortScore}/${shortPillars}`);

  const rawScore = direction === "LONG" ? longScore : shortScore;
  const reasons = (direction === "LONG" ? longReasons : shortReasons).slice(0, 6);
  const scale = input.detail.priceScale ?? 4;
  const entry = roundTo(price, scale);
  const swingBuffer = atrNow * 0.18;
  const structureSl =
    direction === "LONG" ? swingLow(closed, 14) - swingBuffer : swingHigh(closed, 14) + swingBuffer;
  const atrSl = direction === "LONG" ? entry - atrNow * 1.35 : entry + atrNow * 1.35;
  let sl = direction === "LONG" ? Math.min(structureSl, atrSl) : Math.max(structureSl, atrSl);
  sl = roundTo(sl, scale);
  const risk = Math.abs(entry - sl);
  if (risk <= 0) return fail("risk0");
  const riskAtr = risk / atrNow;
  if (riskAtr < 0.9 || riskAtr > 4.2) return fail(`riskAtr:${riskAtr.toFixed(2)}`);

  const tp1 = roundTo(direction === "LONG" ? entry + risk * 1.35 : entry - risk * 1.35, scale);
  const tp2 = roundTo(direction === "LONG" ? entry + risk * 2.35 : entry - risk * 2.35, scale);
  const tp3 = roundTo(direction === "LONG" ? entry + risk * 3.6 : entry - risk * 3.6, scale);
  const zone = atrNow * 0.12;
  const entryLow = roundTo(entry - zone, scale);
  const entryHigh = roundTo(entry + zone, scale);
  const slPct = Math.abs(pctMove(entry, sl));
  const rr = slPct === 0 ? 0 : Math.abs(pctMove(entry, tp2)) / slPct;
  if (rr < 2) return fail(`rr:${rr.toFixed(2)}`);

  reasons.push(
    direction === "LONG"
      ? `Stop sits beyond the recent swing low with ATR buffer (${riskAtr.toFixed(2)}× ATR)`
      : `Stop sits beyond the recent swing high with ATR buffer (${riskAtr.toFixed(2)}× ATR)`,
  );
  reasons.push(`Stepped targets at 1.35R / 2.35R / 3.60R with TP2 R:R ${rr.toFixed(2)}`);

  const structureScore = 14;
  const confluence = Math.max(1, Math.min(99, Math.round(rawScore + structureScore)));
  const grade = gradeFor(confluence);
  if (!grade) return fail(`grade:${confluence}`);
  if (direction === "LONG" && !(sl < entry && tp1 > entry && tp2 > tp1 && tp3 > tp2)) return fail("levels");
  if (direction === "SHORT" && !(sl > entry && tp1 < entry && tp2 < tp1 && tp3 < tp2)) return fail("levels");
  if (!(entry > 0 && sl > 0 && tp1 > 0 && tp2 > 0 && tp3 > 0)) return fail("nonpositive");

  const lev = leverageRange(slPct, input.detail.maxLeverage);
  return {
    id: `${input.symbol}-${input.timeframe}-${direction}-${new Date().toISOString().slice(0, 10)}`,
    symbol: input.symbol,
    displayName: input.displayName,
    direction,
    timeframe: input.timeframe,
    entry,
    entryLow,
    entryHigh,
    tp1,
    tp2,
    tp3,
    sl,
    tp1Pct: pctMove(entry, tp1),
    tp2Pct: pctMove(entry, tp2),
    tp3Pct: pctMove(entry, tp3),
    slPct,
    rr: Number(rr.toFixed(2)),
    confidence: confluence,
    grade,
    confluence,
    leverage: DEFAULT_LEVERAGE,
    leverageMin: lev.min,
    leverageMax: lev.max,
    reasons,
    indicators: {
      ema9: e20,
      ema21: e50,
      ema50: e200,
      rsi14: rsiNow,
      macd: macdNow,
      macdSignal: macdSig,
      macdHist: histNow,
      atr14: atrNow,
      volumeRatio,
    },
    lastPrice: price,
    currentPrice: price,
    fundingRate: funding,
    change24h: input.ticker.riseFallRate,
    priceScale: scale,
    timestamp: new Date().toISOString(),
    candleTime: closed[i].time,
    source: input.source,
    status: "ACTIVE",
    pnlPercent: 0,
  };
}

export function lastIndicatorSnapshot(candles: Candle[]) {
  return {
    close: lastFinite(candles.map((c) => c.close)),
  };
}
