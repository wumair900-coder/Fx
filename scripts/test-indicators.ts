import {
  adx,
  atr,
  bollingerBands,
  ema,
  fibonacciRetracement,
  macd,
  rsi,
  stochasticRsi,
  supertrend,
  supportResistance,
  volumeProfile,
  vwap,
} from "../src/lib/indicators.ts";
import type { Candle } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function series(count: number, start = 100, step = 0.4): Candle[] {
  const candles: Candle[] = [];
  for (let i = 0; i < count; i++) {
    const close = start + i * step;
    candles.push({
      time: 1_700_000_000 + i * 60,
      open: close - 0.1,
      high: close + 0.3,
      low: close - 0.3,
      close,
      volume: 1000 + i * 5,
    });
  }
  return candles;
}

function last(values: number[]) {
  return values[values.length - 1];
}

async function main() {
  const candles = series(240);
  const closes = candles.map((c) => c.close);

  const ema9 = ema(closes, 9);
  const ema21 = ema(closes, 21);
  const ema50 = ema(closes, 50);
  const ema200 = ema(closes, 200);
  assert(Number.isFinite(last(ema9)) && last(ema9) > last(ema21), "EMA 9 should lead EMA 21 in an uptrend");
  assert(last(ema21) > last(ema50) && last(ema50) > last(ema200), "EMA stack should rise in an uptrend");

  const rsi14 = rsi(closes, 14);
  assert(last(rsi14) > 50, `uptrend RSI should be above 50, got ${last(rsi14)}`);

  const macdSet = macd(closes);
  assert(Number.isFinite(last(macdSet.line)) && Number.isFinite(last(macdSet.signal)), "MACD should be finite");

  const atr14 = atr(candles, 14);
  assert(last(atr14) > 0, "ATR should be positive");

  const adx14 = adx(candles, 14);
  assert(last(adx14) > 0, "ADX should be positive in a trend");

  const vwapValues = vwap(candles);
  assert(last(vwapValues) > candles[0].close && last(vwapValues) < last(closes), "VWAP should sit inside the uptrend range");

  const bands = bollingerBands(closes, 20, 2);
  assert(last(bands.upper) > last(bands.middle) && last(bands.middle) > last(bands.lower), "Bollinger bands should be ordered");

  const stoch = stochasticRsi(closes);
  assert(last(stoch.k) >= 0 && last(stoch.k) <= 100, `Stochastic RSI K out of range: ${last(stoch.k)}`);

  const st = supertrend(candles);
  assert(st.direction[st.direction.length - 1] === 1, "Supertrend should be bullish in a steady uptrend");

  const fib = fibonacciRetracement(200, 100);
  assert(Math.abs(fib.fib500 - 150) < 1e-9, "Fib 50% should be the midpoint");
  assert(fib.fib618 < fib.fib500 && fib.fib382 > fib.fib500, "Fib retracements should descend from the high");

  const sr = supportResistance(candles, 40);
  assert(sr.support < sr.resistance, "Support should sit below resistance");

  const profile = volumeProfile(candles, 16);
  assert(profile.bins.length === 16 && Number.isFinite(profile.poc), "Volume profile should return a POC");

  console.log("test-indicators: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
