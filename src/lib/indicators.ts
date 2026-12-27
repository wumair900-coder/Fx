import type { Candle } from "./types";

export function ema(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i];
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function rsi(closes: number[], period = 14): number[] {
  const out = new Array<number>(closes.length).fill(Number.NaN);
  if (closes.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const delta = closes[i] - closes[i - 1];
    if (delta >= 0) gain += delta;
    else loss -= delta;
  }
  gain /= period;
  loss /= period;
  out[period] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  for (let i = period + 1; i < closes.length; i++) {
    const delta = closes[i] - closes[i - 1];
    const g = delta > 0 ? delta : 0;
    const l = delta < 0 ? -delta : 0;
    gain = (gain * (period - 1) + g) / period;
    loss = (loss * (period - 1) + l) / period;
    out[i] = loss === 0 ? 100 : 100 - 100 / (1 + gain / loss);
  }
  return out;
}

export function macd(closes: number[], fast = 12, slow = 26, signalPeriod = 9) {
  const emaFast = ema(closes, fast);
  const emaSlow = ema(closes, slow);
  const line = closes.map((_, i) =>
    Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i]) ? emaFast[i] - emaSlow[i] : Number.NaN,
  );
  const valid = line.map((v) => (Number.isFinite(v) ? v : 0));
  const first = line.findIndex((v) => Number.isFinite(v));
  const signal = new Array<number>(closes.length).fill(Number.NaN);
  const hist = new Array<number>(closes.length).fill(Number.NaN);
  if (first >= 0) {
    const sliced = valid.slice(first);
    const sig = ema(sliced, signalPeriod);
    for (let i = 0; i < sig.length; i++) {
      if (!Number.isFinite(sig[i])) continue;
      signal[first + i] = sig[i];
      hist[first + i] = line[first + i] - sig[i];
    }
  }
  return { line, signal, hist };
}

export function atr(candles: Candle[], period = 14): number[] {
  const out = new Array<number>(candles.length).fill(Number.NaN);
  if (candles.length <= period) return out;
  const trs: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const prevClose = candles[i - 1].close;
    trs.push(
      Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - prevClose),
        Math.abs(candles[i].low - prevClose),
      ),
    );
  }
  let prev = 0;
  for (let i = 1; i <= period; i++) prev += trs[i];
  prev /= period;
  out[period] = prev;
  for (let i = period + 1; i < candles.length; i++) {
    prev = (prev * (period - 1) + trs[i]) / period;
    out[i] = prev;
  }
  return out;
}

export function adx(candles: Candle[], period = 14): number[] {
  const out = new Array<number>(candles.length).fill(Number.NaN);
  if (candles.length <= period * 2) return out;
  const plusDM: number[] = [0];
  const minusDM: number[] = [0];
  const tr: number[] = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const up = candles[i].high - candles[i - 1].high;
    const down = candles[i - 1].low - candles[i].low;
    plusDM.push(up > down && up > 0 ? up : 0);
    minusDM.push(down > up && down > 0 ? down : 0);
    const prevClose = candles[i - 1].close;
    tr.push(Math.max(candles[i].high - candles[i].low, Math.abs(candles[i].high - prevClose), Math.abs(candles[i].low - prevClose)));
  }
  let trSmooth = 0;
  let plusSmooth = 0;
  let minusSmooth = 0;
  for (let i = 1; i <= period; i++) {
    trSmooth += tr[i];
    plusSmooth += plusDM[i];
    minusSmooth += minusDM[i];
  }
  const dx: number[] = new Array(candles.length).fill(Number.NaN);
  const writeDx = (index: number) => {
    const plusDI = trSmooth === 0 ? 0 : (100 * plusSmooth) / trSmooth;
    const minusDI = trSmooth === 0 ? 0 : (100 * minusSmooth) / trSmooth;
    const denom = plusDI + minusDI;
    dx[index] = denom === 0 ? 0 : (100 * Math.abs(plusDI - minusDI)) / denom;
  };
  writeDx(period);
  for (let i = period + 1; i < candles.length; i++) {
    trSmooth = trSmooth - trSmooth / period + tr[i];
    plusSmooth = plusSmooth - plusSmooth / period + plusDM[i];
    minusSmooth = minusSmooth - minusSmooth / period + minusDM[i];
    writeDx(i);
  }
  let adxValue = 0;
  let counted = 0;
  for (let i = period; i < period * 2; i++) {
    if (!Number.isFinite(dx[i])) continue;
    adxValue += dx[i];
    counted += 1;
  }
  if (counted === period) {
    adxValue /= period;
    out[period * 2 - 1] = adxValue;
    for (let i = period * 2; i < candles.length; i++) {
      adxValue = (adxValue * (period - 1) + dx[i]) / period;
      out[i] = adxValue;
    }
  }
  return out;
}

export function roc(closes: number[], period = 10): number[] {
  const out = new Array<number>(closes.length).fill(Number.NaN);
  for (let i = period; i < closes.length; i++) {
    const prev = closes[i - period];
    out[i] = prev ? ((closes[i] - prev) / prev) * 100 : Number.NaN;
  }
  return out;
}

export function sma(values: number[], period: number): number[] {
  const out = new Array<number>(values.length).fill(Number.NaN);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function lastFinite(values: number[]): number {
  for (let i = values.length - 1; i >= 0; i--) {
    if (Number.isFinite(values[i])) return values[i];
  }
  return Number.NaN;
}

export function vwap(candles: Candle[]): number[] {
  const out = new Array<number>(candles.length).fill(Number.NaN);
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < candles.length; i++) {
    const typical = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const volume = Number.isFinite(candles[i].volume) ? Math.max(0, candles[i].volume) : 0;
    pv += typical * volume;
    vol += volume;
    out[i] = vol > 0 ? pv / vol : typical;
  }
  return out;
}

export function bollingerBands(closes: number[], period = 20, mult = 2) {
  const middle = sma(closes, period);
  const upper = new Array<number>(closes.length).fill(Number.NaN);
  const lower = new Array<number>(closes.length).fill(Number.NaN);
  for (let i = period - 1; i < closes.length; i++) {
    let variance = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const delta = closes[j] - middle[i];
      variance += delta * delta;
    }
    const stdev = Math.sqrt(variance / period);
    upper[i] = middle[i] + mult * stdev;
    lower[i] = middle[i] - mult * stdev;
  }
  return { middle, upper, lower };
}

export function stochasticRsi(closes: number[], rsiPeriod = 14, stochPeriod = 14, kPeriod = 3, dPeriod = 3) {
  const rsiValues = rsi(closes, rsiPeriod);
  const raw = new Array<number>(closes.length).fill(Number.NaN);
  for (let i = 0; i < closes.length; i++) {
    if (i < rsiPeriod + stochPeriod - 1) continue;
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    let valid = true;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      if (!Number.isFinite(rsiValues[j])) {
        valid = false;
        break;
      }
      min = Math.min(min, rsiValues[j]);
      max = Math.max(max, rsiValues[j]);
    }
    if (!valid) continue;
    raw[i] = max === min ? 0 : ((rsiValues[i] - min) / (max - min)) * 100;
  }
  const k = sma(
    raw.map((value) => (Number.isFinite(value) ? value : 0)),
    kPeriod,
  ).map((value, i) => (Number.isFinite(raw[i]) || i >= rsiPeriod + stochPeriod + kPeriod - 3 ? value : Number.NaN));
  const d = sma(
    k.map((value) => (Number.isFinite(value) ? value : 0)),
    dPeriod,
  );
  for (let i = 0; i < closes.length; i++) {
    if (!Number.isFinite(raw[i])) {
      k[i] = Number.NaN;
      d[i] = Number.NaN;
    }
  }
  return { k, d, rsi: rsiValues };
}

export function supertrend(candles: Candle[], period = 10, multiplier = 3) {
  const atrValues = atr(candles, period);
  const line = new Array<number>(candles.length).fill(Number.NaN);
  const direction = new Array<1 | -1>(candles.length).fill(1);
  let prevUpper = Number.NaN;
  let prevLower = Number.NaN;
  let prevDir: 1 | -1 = 1;
  for (let i = 0; i < candles.length; i++) {
    if (!Number.isFinite(atrValues[i])) continue;
    const mid = (candles[i].high + candles[i].low) / 2;
    let upper = mid + multiplier * atrValues[i];
    let lower = mid - multiplier * atrValues[i];
    if (Number.isFinite(prevUpper) && candles[i - 1] && candles[i - 1].close <= prevUpper) {
      upper = Math.min(upper, prevUpper);
    }
    if (Number.isFinite(prevLower) && candles[i - 1] && candles[i - 1].close >= prevLower) {
      lower = Math.max(lower, prevLower);
    }
    let dir: 1 | -1 = prevDir;
    if (Number.isFinite(line[i - 1])) {
      if (prevDir === 1 && candles[i].close < lower) dir = -1;
      else if (prevDir === -1 && candles[i].close > upper) dir = 1;
    } else {
      dir = candles[i].close >= mid ? 1 : -1;
    }
    line[i] = dir === 1 ? lower : upper;
    direction[i] = dir;
    prevUpper = upper;
    prevLower = lower;
    prevDir = dir;
  }
  return { line, direction };
}

export function fibonacciRetracement(high: number, low: number) {
  const span = high - low;
  return {
    high,
    low,
    fib236: high - span * 0.236,
    fib382: high - span * 0.382,
    fib500: high - span * 0.5,
    fib618: high - span * 0.618,
    fib786: high - span * 0.786,
  };
}

export function swingFibonacci(candles: Candle[], lookback = 50) {
  const window = candles.slice(-Math.max(10, lookback));
  if (!window.length) {
    return fibonacciRetracement(Number.NaN, Number.NaN);
  }
  const high = Math.max(...window.map((c) => c.high));
  const low = Math.min(...window.map((c) => c.low));
  return fibonacciRetracement(high, low);
}

export function supportResistance(candles: Candle[], lookback = 40) {
  const window = candles.slice(-Math.max(10, lookback));
  if (!window.length) return { support: Number.NaN, resistance: Number.NaN };
  const lows = window.map((c) => c.low).sort((a, b) => a - b);
  const highs = window.map((c) => c.high).sort((a, b) => a - b);
  const support = lows[Math.floor(lows.length * 0.15)] ?? lows[0];
  const resistance = highs[Math.ceil(highs.length * 0.85) - 1] ?? highs[highs.length - 1];
  return { support, resistance };
}

export type VolumeProfileBin = { price: number; volume: number };

export function volumeProfile(candles: Candle[], bins = 24) {
  if (!candles.length) return { bins: [] as VolumeProfileBin[], poc: Number.NaN, valueAreaLow: Number.NaN, valueAreaHigh: Number.NaN };
  const high = Math.max(...candles.map((c) => c.high));
  const low = Math.min(...candles.map((c) => c.low));
  const span = high - low || 1;
  const size = Math.max(4, bins);
  const buckets = new Array<number>(size).fill(0);
  for (const candle of candles) {
    const typical = (candle.high + candle.low + candle.close) / 3;
    const idx = Math.max(0, Math.min(size - 1, Math.floor(((typical - low) / span) * size)));
    buckets[idx] += Number.isFinite(candle.volume) ? candle.volume : 0;
  }
  const profile = buckets.map((volume, i) => ({
    price: low + ((i + 0.5) / size) * span,
    volume,
  }));
  let pocIdx = 0;
  for (let i = 1; i < profile.length; i++) {
    if (profile[i].volume > profile[pocIdx].volume) pocIdx = i;
  }
  const total = buckets.reduce((sum, value) => sum + value, 0);
  let covered = profile[pocIdx]?.volume ?? 0;
  let left = pocIdx;
  let right = pocIdx;
  while (covered < total * 0.7 && (left > 0 || right < profile.length - 1)) {
    const nextLeft = left > 0 ? profile[left - 1].volume : -1;
    const nextRight = right < profile.length - 1 ? profile[right + 1].volume : -1;
    if (nextRight > nextLeft) {
      right += 1;
      covered += profile[right].volume;
    } else if (left > 0) {
      left -= 1;
      covered += profile[left].volume;
    } else {
      break;
    }
  }
  return {
    bins: profile,
    poc: profile[pocIdx]?.price ?? Number.NaN,
    valueAreaLow: profile[left]?.price ?? Number.NaN,
    valueAreaHigh: profile[right]?.price ?? Number.NaN,
  };
}

export function correlation(a: number[], b: number[]) {
  const n = Math.min(a.length, b.length);
  if (n < 8) return Number.NaN;
  const xs = a.slice(-n);
  const ys = b.slice(-n);
  const meanX = xs.reduce((sum, value) => sum + value, 0) / n;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const den = Math.sqrt(denX * denY);
  return den === 0 ? Number.NaN : num / den;
}

export function returns(closes: number[]) {
  const out: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i - 1]) out.push((closes[i] - closes[i - 1]) / closes[i - 1]);
  }
  return out;
}

export function crossedUp(fast: number[], slow: number[], lookback = 3): boolean {
  const end = fast.length - 1;
  for (let i = Math.max(1, end - lookback + 1); i <= end; i++) {
    if (
      Number.isFinite(fast[i]) &&
      Number.isFinite(slow[i]) &&
      Number.isFinite(fast[i - 1]) &&
      Number.isFinite(slow[i - 1]) &&
      fast[i - 1] <= slow[i - 1] &&
      fast[i] > slow[i]
    ) {
      return true;
    }
  }
  return false;
}

export function crossedDown(fast: number[], slow: number[], lookback = 3): boolean {
  const end = fast.length - 1;
  for (let i = Math.max(1, end - lookback + 1); i <= end; i++) {
    if (
      Number.isFinite(fast[i]) &&
      Number.isFinite(slow[i]) &&
      Number.isFinite(fast[i - 1]) &&
      Number.isFinite(slow[i - 1]) &&
      fast[i - 1] >= slow[i - 1] &&
      fast[i] < slow[i]
    ) {
      return true;
    }
  }
  return false;
}
