import {
  atr,
  crossedDown,
  crossedUp,
  ema,
  lastFinite,
  macd,
  rsi,
  sma,
} from "./indicators";
import type { Candle, ContractDetail, DataSource, Direction, Signal, Ticker, Timeframe } from "./types";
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

export function analyzeCandles(input: {
  symbol: string;
  displayName: string;
  candles: Candle[];
  ticker: Ticker;
  detail: ContractDetail;
  timeframe: Timeframe;
  source: DataSource;
}): Signal | null {
  const closed = closedCandles(input.candles, input.timeframe);
  if (closed.length < 60) return null;

  const closes = closed.map((c) => c.close);
  const volumes = closed.map((c) => c.volume);
  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const rsi14 = rsi(closes, 14);
  const macdSet = macd(closes, 12, 26, 9);
  const atr14 = atr(closed, 14);
  const volSma = sma(volumes, 20);

  const i = closed.length - 1;
  const prev = i - 1;
  const price = input.ticker.lastPrice || closed[i].close;
  const e9 = ema9[i];
  const e21 = ema21[i];
  const e50 = ema50[i];
  const rsiNow = rsi14[i];
  const rsiPrev = rsi14[prev];
  const macdNow = macdSet.line[i];
  const macdSig = macdSet.signal[i];
  const histNow = macdSet.hist[i];
  const histPrev = macdSet.hist[prev];
  const atrNow = atr14[i];
  const volNow = volumes[i];
  const volAvg = volSma[i];
  const volumeRatio = volAvg > 0 ? volNow / volAvg : 1;

  if (![e9, e21, e50, rsiNow, macdNow, macdSig, histNow, atrNow].every(Number.isFinite) || atrNow <= 0) {
    return null;
  }

  const longReasons: string[] = [];
  const shortReasons: string[] = [];
  let longScore = 38;
  let shortScore = 38;

  const bullStack = e9 > e21 && e21 > e50;
  const bearStack = e9 < e21 && e21 < e50;
  if (bullStack) {
    longScore += 14;
    longReasons.push("EMA 9/21/50 bullish stack confirms uptrend");
  }
  if (bearStack) {
    shortScore += 14;
    shortReasons.push("EMA 9/21/50 bearish stack confirms downtrend");
  }
  if (price > e50) {
    longScore += 6;
    longReasons.push("Price holding above EMA 50");
  } else {
    shortScore += 6;
    shortReasons.push("Price holding below EMA 50");
  }
  if (crossedUp(ema9, ema21, 3)) {
    longScore += 12;
    longReasons.push("EMA 9 crossed above EMA 21");
  }
  if (crossedDown(ema9, ema21, 3)) {
    shortScore += 12;
    shortReasons.push("EMA 9 crossed below EMA 21");
  }

  if (rsiNow < 32 && rsiNow > rsiPrev) {
    longScore += 12;
    longReasons.push("RSI oversold bounce from below 32");
  } else if (rsiNow >= 45 && rsiNow <= 62 && rsiNow > rsiPrev) {
    longScore += 8;
    longReasons.push("RSI recovering through the midline with upside momentum");
  } else if (rsiNow > 72) {
    longScore -= 8;
    shortScore += 6;
    shortReasons.push("RSI overbought, fade risk elevated");
  }

  if (rsiNow > 68 && rsiNow < rsiPrev) {
    shortScore += 12;
    shortReasons.push("RSI overbought rejection from above 68");
  } else if (rsiNow <= 55 && rsiNow >= 38 && rsiNow < rsiPrev) {
    shortScore += 8;
    shortReasons.push("RSI rolling over from the midline with downside momentum");
  } else if (rsiNow < 28) {
    shortScore -= 8;
    longScore += 6;
    longReasons.push("RSI deeply oversold, bounce risk elevated");
  }

  if (macdNow > macdSig && histNow > 0) {
    longScore += 10;
    longReasons.push("MACD line above signal with positive histogram");
  }
  if (macdNow < macdSig && histNow < 0) {
    shortScore += 10;
    shortReasons.push("MACD line below signal with negative histogram");
  }
  if (crossedUp(macdSet.line, macdSet.signal, 3)) {
    longScore += 8;
    longReasons.push("MACD bullish cross in the last three closes");
  }
  if (crossedDown(macdSet.line, macdSet.signal, 3)) {
    shortScore += 8;
    shortReasons.push("MACD bearish cross in the last three closes");
  }
  if (histNow > histPrev && histNow > 0) {
    longScore += 4;
    longReasons.push("MACD histogram expanding higher");
  }
  if (histNow < histPrev && histNow < 0) {
    shortScore += 4;
    shortReasons.push("MACD histogram expanding lower");
  }

  if (volumeRatio >= 1.8) {
    if (closed[i].close >= closed[i].open) {
      longScore += 10;
      longReasons.push(`Volume surge ${volumeRatio.toFixed(2)}× the 20-period average on an up candle`);
    } else {
      shortScore += 10;
      shortReasons.push(`Volume surge ${volumeRatio.toFixed(2)}× the 20-period average on a down candle`);
    }
  } else if (volumeRatio >= 1.35) {
    if (closed[i].close >= closed[i].open) {
      longScore += 6;
      longReasons.push(`Volume momentum ${volumeRatio.toFixed(2)}× average supports the bid`);
    } else {
      shortScore += 6;
      shortReasons.push(`Volume momentum ${volumeRatio.toFixed(2)}× average supports the offer`);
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

  const direction: Direction = longScore >= shortScore ? "LONG" : "SHORT";
  const rawScore = direction === "LONG" ? longScore : shortScore;
  const opposing = direction === "LONG" ? shortScore : longScore;
  const confidence = Math.max(1, Math.min(99, Math.round(rawScore - Math.max(0, opposing - 50) * 0.25)));
  const reasons = (direction === "LONG" ? longReasons : shortReasons).slice(0, 6);
  if (reasons.length === 0) {
    reasons.push(
      direction === "LONG"
        ? "Composite trend, momentum, and volume scores lean long"
        : "Composite trend, momentum, and volume scores lean short",
    );
  }
  reasons.push(`ATR(14) volatility stop sized at 1.4× ATR (${atrNow.toPrecision(4)})`);

  const scale = input.detail.priceScale ?? 4;
  const entry = roundTo(price, scale);
  const zone = atrNow * 0.12;
  const risk = atrNow * 1.4;
  const sl = roundTo(direction === "LONG" ? entry - risk : entry + risk, scale);
  const tp1 = roundTo(direction === "LONG" ? entry + risk : entry - risk, scale);
  const tp2 = roundTo(direction === "LONG" ? entry + atrNow * 2.2 : entry - atrNow * 2.2, scale);
  const tp3 = roundTo(direction === "LONG" ? entry + atrNow * 3.2 : entry - atrNow * 3.2, scale);
  const entryLow = roundTo(entry - zone, scale);
  const entryHigh = roundTo(entry + zone, scale);
  const slPct = Math.abs(pctMove(entry, sl));
  const rr = slPct === 0 ? 0 : Math.abs(pctMove(entry, tp2)) / slPct;
  const lev = leverageRange(slPct, input.detail.maxLeverage);

  if (!(entry > 0 && sl > 0 && tp1 > 0 && tp2 > 0 && tp3 > 0)) return null;
  if (direction === "LONG" && !(sl < entry && tp1 > entry && tp2 > tp1 && tp3 > tp2)) return null;
  if (direction === "SHORT" && !(sl > entry && tp1 < entry && tp2 < tp1 && tp3 < tp2)) return null;

  return {
    id: `${input.symbol}-${input.timeframe}-${direction}-${Date.now()}`,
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
    confidence,
    leverageMin: lev.min,
    leverageMax: lev.max,
    reasons,
    indicators: {
      ema9: e9,
      ema21: e21,
      ema50: e50,
      rsi14: rsiNow,
      macd: macdNow,
      macdSignal: macdSig,
      macdHist: histNow,
      atr14: atrNow,
      volumeRatio,
    },
    lastPrice: price,
    fundingRate: funding,
    change24h: input.ticker.riseFallRate,
    priceScale: scale,
    timestamp: new Date().toISOString(),
    source: input.source,
  };
}

export function lastIndicatorSnapshot(candles: Candle[]) {
  return {
    close: lastFinite(candles.map((c) => c.close)),
  };
}
