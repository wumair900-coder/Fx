import { correlation, ema, lastFinite, returns, rsi } from "./indicators";
import { trendFromEmas } from "./engine";
import type { AnalystReport, Candle, DataStamp, Listing, TrendDirection } from "./types";

function trendOf(candles: Candle[], lastPrice: number): { trend: TrendDirection; rsi: number | null } {
  if (candles.length < 50) return { trend: "NEUTRAL", rsi: null };
  const closes = candles.map((c) => c.close);
  const ema9 = lastFinite(ema(closes, 9));
  const ema21 = lastFinite(ema(closes, 21));
  const ema50 = lastFinite(ema(closes, 50));
  const rsiNow = lastFinite(rsi(closes, 14));
  return {
    trend: trendFromEmas(lastPrice, ema9, ema21, ema50),
    rsi: Number.isFinite(rsiNow) ? rsiNow : null,
  };
}

function structureNote(candles: Candle[]) {
  if (candles.length < 20) return "Not enough closed candles to describe market structure.";
  const recent = candles.slice(-10);
  const prior = candles.slice(-20, -10);
  const higherHigh = Math.max(...recent.map((c) => c.high)) > Math.max(...prior.map((c) => c.high));
  const higherLow = Math.min(...recent.map((c) => c.low)) > Math.min(...prior.map((c) => c.low));
  const lowerHigh = Math.max(...recent.map((c) => c.high)) < Math.max(...prior.map((c) => c.high));
  const lowerLow = Math.min(...recent.map((c) => c.low)) < Math.min(...prior.map((c) => c.low));
  if (higherHigh && higherLow) return "BTC market structure is printing higher highs and higher lows.";
  if (lowerHigh && lowerLow) return "BTC market structure is printing lower highs and lower lows.";
  return "BTC market structure is mixed, with overlapping swing highs and lows.";
}

export function buildAnalystReport(input: {
  listings: Listing[];
  btcCandles: Candle[];
  ethCandles: Candle[];
  stamp: DataStamp;
}): AnalystReport {
  const btc = input.listings.find((item) => item.symbol === "BTC_USDT");
  const eth = input.listings.find((item) => item.symbol === "ETH_USDT");
  const btcTrend = trendOf(input.btcCandles, btc?.lastPrice ?? input.btcCandles.at(-1)?.close ?? 0);
  const ethTrend = trendOf(input.ethCandles, eth?.lastPrice ?? input.ethCandles.at(-1)?.close ?? 0);
  const alts = input.listings.filter((item) => item.symbol !== "BTC_USDT" && item.amount24 > 0);
  const altBull = alts.filter((item) => item.change24h > 0).length;
  const altRatio = alts.length ? altBull / alts.length : 0;
  const cryptoDirection: TrendDirection =
    btcTrend.trend === "BULLISH" && altRatio >= 0.55
      ? "BULLISH"
      : btcTrend.trend === "BEARISH" && altRatio <= 0.45
        ? "BEARISH"
        : "NEUTRAL";
  const btcRet = returns(input.btcCandles.map((c) => c.close));
  const ethRet = returns(input.ethCandles.map((c) => c.close));
  const corr = correlation(btcRet, ethRet);
  const lastBtc = input.btcCandles.at(-1);
  const prevBtc = input.btcCandles.at(-2);
  const reversal =
    lastBtc && prevBtc && btcTrend.rsi != null
      ? btcTrend.rsi >= 70 && lastBtc.close < prevBtc.close
        ? "BTC RSI is stretched and the latest candle closed lower — a possible bearish reversal watch."
        : btcTrend.rsi <= 30 && lastBtc.close > prevBtc.close
          ? "BTC RSI is washed out and the latest candle closed higher — a possible bullish reversal watch."
          : null
      : null;
  const lookback = input.btcCandles.slice(-21, -1);
  const breakout =
    lastBtc && lookback.length
      ? lastBtc.close > Math.max(...lookback.map((c) => c.high))
        ? "BTC closed above the recent 20-candle high — breakout watch, confirm with volume."
        : lastBtc.close < Math.min(...lookback.map((c) => c.low))
          ? "BTC closed below the recent 20-candle low — breakdown watch, confirm with volume."
          : null
      : null;
  const volRecent = input.btcCandles.slice(-5).reduce((sum, c) => sum + c.volume, 0);
  const volPrior = input.btcCandles.slice(-25, -5).reduce((sum, c) => sum + c.volume, 0) / 4 || 1;
  const volumeConfirmation =
    volRecent > volPrior * 1.2
      ? "Recent BTC volume is above its prior average, so directional moves have volume confirmation."
      : "Recent BTC volume is not expanding versus its prior average.";

  return {
    btc: {
      symbol: "BTC_USDT",
      lastPrice: btc?.lastPrice ?? lastBtc?.close ?? 0,
      change24h: btc?.change24h ?? 0,
      trend: btcTrend.trend,
      rsi: btcTrend.rsi,
    },
    eth: {
      symbol: "ETH_USDT",
      lastPrice: eth?.lastPrice ?? input.ethCandles.at(-1)?.close ?? 0,
      change24h: eth?.change24h ?? 0,
      trend: ethTrend.trend,
      rsi: ethTrend.rsi,
    },
    cryptoDirection,
    altcoinCondition: `${(altRatio * 100).toFixed(1)}% of liquid USDT perpetuals are green on the MEXC 24h tape.`,
    btcAltCorrelation: Number.isFinite(corr) ? corr : null,
    correlationNote: Number.isFinite(corr)
      ? `BTC/ETH return correlation over the loaded candles is ${corr.toFixed(2)}. Altcoin beta is inferred from this relationship plus the 24h tape.`
      : "BTC/ETH correlation needs more overlapping candles.",
    reversal,
    breakout,
    volumeConfirmation,
    structure: structureNote(input.btcCandles),
    bullishScenario:
      cryptoDirection === "BULLISH"
        ? "If BTC holds its EMA stack and altcoin breadth stays positive, continuation of the current bid is the higher-probability path. This is a scenario, not a forecast of profit."
        : "A bullish scenario needs BTC to reclaim EMA 21/50 and for altcoin breadth to recover above 55%.",
    bearishScenario:
      cryptoDirection === "BEARISH"
        ? "If BTC remains below its EMA stack and breadth stays weak, further downside is the higher-probability path. This is a scenario, not a forecast of profit."
        : "A bearish scenario needs BTC to lose EMA 21/50 and for altcoin breadth to slip under 45%.",
    lastUpdated: new Date().toISOString(),
    stamp: input.stamp,
  };
}
