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
