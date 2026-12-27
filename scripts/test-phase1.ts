import { buildAnalystReport } from "../src/lib/analyst.ts";
import { estimatedLiquidationZones, squeezeSignal, takerSentiment } from "../src/lib/derivatives.ts";
import { displaySignalStatus, recommendedLeverage } from "../src/lib/engine.ts";
import { parseMexcWsPayload, subscribeTickersMessage } from "../src/lib/mexcWs.ts";
import { buildScannerSnapshot } from "../src/lib/scanner.ts";
import { bookImbalance, buildWhaleAlerts, detectStopHunt } from "../src/lib/smartMoney.ts";
import type { Candle, Listing, SourceMeta } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function listing(partial: Partial<Listing> & Pick<Listing, "symbol" | "lastPrice" | "change24h" | "amount24">): Listing {
  return {
    displayName: partial.symbol,
    baseCoin: partial.symbol.split("_")[0],
    quoteCoin: "USDT",
    settleCoin: "USDT",
    volume24: partial.amount24,
    high24: partial.lastPrice * 1.04,
    low24: partial.lastPrice * 0.96,
    fundingRate: 0.0001,
    holdVol: 1_000_000,
    isNew: false,
    isHot: true,
    maxLeverage: 50,
    priceScale: 2,
    createTime: 0,
    bias: null,
    confidence: null,
    ...partial,
  };
}

const meta: SourceMeta = {
  source: "live",
  fetchedAt: "2026-12-27T00:00:00.000Z",
  stale: false,
  error: null,
  live: true,
};

async function main() {
  const listings = [
    listing({ symbol: "BTC_USDT", lastPrice: 50000, change24h: 0.01, amount24: 80_000_000 }),
    listing({ symbol: "ETH_USDT", lastPrice: 3000, change24h: -0.02, amount24: 40_000_000 }),
    listing({ symbol: "SOL_USDT", lastPrice: 140, change24h: 0.08, amount24: 12_000_000, high24: 150, low24: 120 }),
    listing({ symbol: "DOGE_USDT", lastPrice: 0.12, change24h: -0.09, amount24: 9_000_000 }),
  ];
  const scanner = buildScannerSnapshot(listings, meta, 4);
  assert(scanner.stamp.kind === "exchange", "scanner metrics must be labeled exchange data");
  assert(scanner.topGainers[0].symbol === "SOL_USDT", "top gainer should be SOL");
  assert(scanner.topLosers[0].symbol === "DOGE_USDT", "top loser should be DOGE");
  assert(scanner.highVolume[0].symbol === "BTC_USDT", "high volume should rank BTC first");
  assert(scanner.suddenMoves.some((row) => row.symbol === "SOL_USDT"), "8% move should count as sudden");
  assert(scanner.stamp.source.includes("MEXC"), "scanner source must name MEXC");

  const parsed = parseMexcWsPayload(
    JSON.stringify({
      channel: "push.tickers",
      data: [{ symbol: "BTC_USDT", lastPrice: 50100, riseFallRate: 0.012, amount24: 81_000_000, holdVol: 123 }],
    }),
  );
  assert(parsed.tickers[0]?.lastPrice === 50100, "websocket parser should read lastPrice");
  assert(subscribeTickersMessage().includes("sub.tickers"), "ticker subscription payload missing");

  const deals = [
    { price: 100, volume: 2, side: "buy" as const, notional: 200, time: 1 },
    { price: 100, volume: 20, side: "buy" as const, notional: 2000, time: 2 },
    { price: 100, volume: 1, side: "sell" as const, notional: 100, time: 3 },
  ];
  const sentiment = takerSentiment(deals);
  assert((sentiment.longPct ?? 0) > 80, "taker buy flow should dominate this fixture");

  const zones = estimatedLiquidationZones(100, [10]);
  assert(zones[0].longLiq < 100 && zones[0].shortLiq > 100, "estimated liquidation zones should sit beyond price");

  const squeeze = squeezeSignal({ fundingRate: 0.0004, holdVolChangePct: 3, change24h: 0.03 });
  assert(squeeze.squeeze === "long_squeeze_risk", "crowded long conditions should flag squeeze risk");

  const candles: Candle[] = [];
  for (let i = 0; i < 12; i++) {
    candles.push({ time: i, open: 100, high: 101, low: 99, close: 100.2, volume: 1000 });
  }
  candles[candles.length - 1] = { time: 12, open: 100, high: 104, low: 99.5, close: 100.1, volume: 1800 };
  const hunt = detectStopHunt(candles);
  assert(hunt?.side === "sell", "wick above swing high that closes back inside should flag a stop hunt");

  const alerts = buildWhaleAlerts({
    symbol: "BTC_USDT",
    deals,
    book: {
      bids: [{ price: 100, volume: 80 }],
      asks: [{ price: 100.1, volume: 10 }],
      bestBid: 100,
      bestAsk: 100.1,
      spreadPct: 0.1,
      depthUsdt: 50_000,
    },
    candles,
    amount24: 12_000_000,
    previousAmount24: 10_000_000,
    exchangeStamp: { kind: "exchange", source: "MEXC Futures deals and depth", fetchedAt: meta.fetchedAt },
    inferredStamp: { kind: "inferred", source: "Inferred from MEXC candles", fetchedAt: meta.fetchedAt },
  });
  assert(alerts.some((alert) => alert.stamp.kind === "exchange"), "whale tracker should emit exchange-data alerts");
  assert(alerts.some((alert) => alert.kind === "book_imbalance"), "book imbalance should be detected");
  assert(bookImbalance({
    bids: [{ price: 1, volume: 80 }],
    asks: [{ price: 1, volume: 20 }],
    bestBid: 1,
    bestAsk: 1,
    spreadPct: 0,
    depthUsdt: 1,
  }).imbalance > 0.5, "bid-heavy book should have positive imbalance");

  const hour: Candle[] = [];
  for (let i = 0; i < 80; i++) {
    const close = 100 + i * 0.5;
    hour.push({ time: 1_700_000_000 + i * 3600, open: close, high: close + 0.4, low: close - 0.4, close, volume: 2000 + i });
  }
  const report = buildAnalystReport({
    listings,
    btcCandles: hour,
    ethCandles: hour.map((candle) => ({ ...candle, close: candle.close * 0.06, open: candle.open * 0.06, high: candle.high * 0.06, low: candle.low * 0.06 })),
    stamp: { kind: "exchange", source: "MEXC BTC/ETH tickers and 1h klines", fetchedAt: meta.fetchedAt },
  });
  assert(report.btc.trend === "BULLISH", `analyst should read the BTC uptrend, got ${report.btc.trend}`);
  assert(report.stamp.kind === "exchange", "analyst report must carry an exchange stamp");
  assert(!/guaranteed profit/i.test(report.bullishScenario), "analyst must not claim guaranteed profit");

  assert(displaySignalStatus("ACTIVE") === "ACTIVE", "active status mapping");
  assert(displaySignalStatus("TP3_HIT") === "TP HIT", "tp status mapping");
  assert(displaySignalStatus("SL_HIT") === "SL HIT", "sl status mapping");
  assert(displaySignalStatus("CLOSED") === "CANCELLED", "closed status mapping");
  assert(recommendedLeverage(4, 50) <= 5, "high ATR should recommend lower leverage");

  console.log("test-phase1: ok", { alerts: alerts.length, scannerPairs: scanner.pairsDetected });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
