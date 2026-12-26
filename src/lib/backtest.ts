import { DEFAULT_FEE_PCT, DEFAULT_LEVERAGE } from "../config/trading";
import { analyzeCandles, closedCandles } from "./engine";
import { netLeveragedPnlPct } from "./leverage";
import { getKlinesRange } from "./mexc";
import { getAppSettings, scannerRulesFromSettings } from "./settings";
import type { Candle, ContractDetail, Direction, Ticker, Timeframe } from "./types";
import { TIMEFRAME_SECONDS } from "./types";

export type BacktestTrade = {
  entryTime: string;
  closeTime: string;
  side: Direction;
  entry: number;
  exit: number;
  result: "WIN" | "LOSS";
  leveragedPnlPct: number;
  tp1Hit: boolean;
  tp2Hit: boolean;
  tp3Hit: boolean;
  slHit: boolean;
};

export type BacktestResult = {
  symbol: string;
  timeframe: Timeframe;
  days: number;
  candlesAnalyzed: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  tp1Hits: number;
  tp2Hits: number;
  tp3Hits: number;
  slHits: number;
  netLeveragedPnlPct: number;
  maxDrawdownPct: number;
  profitFactor: number | null;
  feePct: number;
  leverage: number;
  disclaimer: string;
  factorNote: string;
  volumeNote: string;
  trades: BacktestTrade[];
};

const DISCLAIMER = "Historical backtest on real MEXC candles — past performance does not guarantee future results";
const FACTOR_NOTE =
  "Historical order-book depth and live deal flow are not available in MEXC klines, so this backtest scores only momentum, trend, volume, volatility, and 4h alignment.";
const VOLUME_NOTE =
  "24h USDT volume uses the real MEXC kline amount field. Historical spread and order-book depth are not in klines, so those live filters are not applied and are not invented.";

function isoFromCandle(candle: Candle, timeframe: Timeframe) {
  return new Date((candle.time + TIMEFRAME_SECONDS[timeframe]) * 1000).toISOString();
}

function tickerFromWindow(symbol: string, candles: Candle[], timeframe: Timeframe): Ticker {
  const last = candles[candles.length - 1];
  const barsPerDay = Math.max(1, Math.round(86400 / TIMEFRAME_SECONDS[timeframe]));
  const day = candles.slice(-barsPerDay);
  const amount24 = day.reduce((sum, candle) => sum + (Number.isFinite(candle.amount) ? Number(candle.amount) : 0), 0);
  return {
    symbol,
    lastPrice: last.close,
    bid1: last.close,
    ask1: last.close,
    volume24: day.reduce((sum, candle) => sum + candle.volume, 0),
    amount24,
    high24Price: Math.max(...day.map((candle) => candle.high)),
    lower24Price: Math.min(...day.map((candle) => candle.low)),
    riseFallRate: day[0]?.close ? (last.close - day[0].close) / day[0].close : 0,
    riseFallValue: last.close - (day[0]?.close ?? last.close),
    fundingRate: 0,
    fairPrice: last.close,
    indexPrice: last.close,
    timestamp: last.time * 1000,
  };
}

const DETAIL: ContractDetail = {
  symbol: "BACKTEST",
  displayNameEn: "BACKTEST",
  baseCoin: "BACKTEST",
  quoteCoin: "USDT",
  settleCoin: "USDT",
  futureType: 1,
  state: 0,
  type: 1,
  isNew: false,
  isHot: false,
  maxLeverage: 50,
  minLeverage: 1,
  priceScale: 4,
  priceUnit: 0.0001,
  createTime: 0,
  apiAllowed: true,
};

export function runBacktestOnCandles(input: {
  symbol: string;
  timeframe: Timeframe;
  candles: Candle[];
  higherTimeframeCandles: Candle[];
  leverage?: number;
  feePct?: number;
  rules?: ReturnType<typeof scannerRulesFromSettings>;
}): BacktestResult {
  const leverage = input.leverage ?? DEFAULT_LEVERAGE;
  const feePct = input.feePct ?? DEFAULT_FEE_PCT;
  const candles = closedCandles(input.candles, input.timeframe);
  const trades: BacktestTrade[] = [];
  let open: {
    side: Direction;
    entry: number;
    sl: number;
    tp1: number;
    tp2: number;
    tp3: number;
    entryIndex: number;
    tp1Hit: boolean;
    tp2Hit: boolean;
  } | null = null;

  for (let i = 210; i < candles.length; i++) {
    const bar = candles[i];
    if (open && i > open.entryIndex) {
      const long = open.side === "LONG";
      const slHit = long ? bar.low <= open.sl : bar.high >= open.sl;
      const tp1Hit = long ? bar.high >= open.tp1 : bar.low <= open.tp1;
      const tp2Hit = long ? bar.high >= open.tp2 : bar.low <= open.tp2;
      const tp3Hit = long ? bar.high >= open.tp3 : bar.low <= open.tp3;
      if (slHit) {
        const pnl = netLeveragedPnlPct(open.side, open.entry, open.sl, leverage, feePct);
        trades.push({
          entryTime: isoFromCandle(candles[open.entryIndex], input.timeframe),
          closeTime: isoFromCandle(bar, input.timeframe),
          side: open.side,
          entry: open.entry,
          exit: open.sl,
          result: "LOSS",
          leveragedPnlPct: pnl,
          tp1Hit: open.tp1Hit,
          tp2Hit: open.tp2Hit,
          tp3Hit: false,
          slHit: true,
        });
        open = null;
      } else {
        if (tp1Hit) open.tp1Hit = true;
        if (tp2Hit) open.tp2Hit = true;
        if (tp3Hit) {
          const pnl = netLeveragedPnlPct(open.side, open.entry, open.tp3, leverage, feePct);
          trades.push({
            entryTime: isoFromCandle(candles[open.entryIndex], input.timeframe),
            closeTime: isoFromCandle(bar, input.timeframe),
            side: open.side,
            entry: open.entry,
            exit: open.tp3,
            result: pnl >= 0 ? "WIN" : "LOSS",
            leveragedPnlPct: pnl,
            tp1Hit: true,
            tp2Hit: true,
            tp3Hit: true,
            slHit: false,
          });
          open = null;
        }
      }
    }

    if (open) continue;
    const window = candles.slice(0, i + 1);
    const asOfSec = bar.time + TIMEFRAME_SECONDS[input.timeframe];
    const htf = input.higherTimeframeCandles.filter((candle) => candle.time + TIMEFRAME_SECONDS["4h"] <= asOfSec);
    const signal = analyzeCandles({
      symbol: input.symbol,
      displayName: input.symbol,
      candles: window,
      higherTimeframeCandles: htf,
      ticker: tickerFromWindow(input.symbol, window, input.timeframe),
      detail: { ...DETAIL, symbol: input.symbol },
      timeframe: input.timeframe,
      source: "live",
      historicalBacktest: true,
      asOfSec,
      rules: input.rules,
    });
    if (!signal) continue;
    open = {
      side: signal.direction,
      entry: signal.entry,
      sl: signal.sl,
      tp1: signal.tp1,
      tp2: signal.tp2,
      tp3: signal.tp3,
      entryIndex: i,
      tp1Hit: false,
      tp2Hit: false,
    };
  }

  const wins = trades.filter((trade) => trade.result === "WIN").length;
  const losses = trades.filter((trade) => trade.result === "LOSS").length;
  const grossWin = trades.filter((trade) => trade.leveragedPnlPct > 0).reduce((sum, trade) => sum + trade.leveragedPnlPct, 0);
  const grossLoss = Math.abs(trades.filter((trade) => trade.leveragedPnlPct < 0).reduce((sum, trade) => sum + trade.leveragedPnlPct, 0));
  let equity = 0;
  let peak = 0;
  let maxDrawdownPct = 0;
  for (const trade of trades) {
    equity += trade.leveragedPnlPct;
    peak = Math.max(peak, equity);
    maxDrawdownPct = Math.max(maxDrawdownPct, peak - equity);
  }

  return {
    symbol: input.symbol,
    timeframe: input.timeframe,
    days: 90,
    candlesAnalyzed: candles.length,
    totalTrades: trades.length,
    wins,
    losses,
    winRate: trades.length ? wins / trades.length : 0,
    tp1Hits: trades.filter((trade) => trade.tp1Hit).length,
    tp2Hits: trades.filter((trade) => trade.tp2Hit).length,
    tp3Hits: trades.filter((trade) => trade.tp3Hit).length,
    slHits: trades.filter((trade) => trade.slHit).length,
    netLeveragedPnlPct: Number(trades.reduce((sum, trade) => sum + trade.leveragedPnlPct, 0).toFixed(4)),
    maxDrawdownPct: Number(maxDrawdownPct.toFixed(4)),
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(4)) : null,
    feePct,
    leverage,
    disclaimer: DISCLAIMER,
    factorNote: FACTOR_NOTE,
    volumeNote: VOLUME_NOTE,
    trades,
  };
}

export async function runHistoricalBacktest(symbol: string, timeframe: Timeframe) {
  const end = Math.floor(Date.now() / 1000);
  const start = end - 90 * 24 * 60 * 60;
  const htfStart = start - 60 * TIMEFRAME_SECONDS["4h"];
  const [candles, higher] = await Promise.all([
    getKlinesRange(symbol, timeframe, start, end),
    getKlinesRange(symbol, "4h", htfStart, end),
  ]);
  const settings = await getAppSettings();
  return runBacktestOnCandles({
    symbol,
    timeframe,
    candles,
    higherTimeframeCandles: higher,
    leverage: settings.defaultLeverage,
    feePct: settings.defaultFeePct,
    rules: scannerRulesFromSettings(settings),
  });
}
