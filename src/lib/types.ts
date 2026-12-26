export type Timeframe = "5m" | "15m" | "1h" | "4h" | "1d";
export type Direction = "LONG" | "SHORT";
export type DataSource = "live" | "cached" | "fallback";
export type SignalStatus = "ACTIVE" | "OPEN" | "TP1_HIT" | "TP2_HIT" | "TP3_HIT" | "TP_HIT" | "SL_HIT" | "CLOSED" | "TIME_CLOSE";
export type SignalGrade = "A+" | "A" | "B+";

export const TIMEFRAMES: Timeframe[] = ["5m", "15m", "1h", "4h", "1d"];

export const MEXC_INTERVAL: Record<Timeframe, string> = {
  "5m": "Min5",
  "15m": "Min15",
  "1h": "Min60",
  "4h": "Hour4",
  "1d": "Day1",
};

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  "5m": 5 * 60,
  "15m": 15 * 60,
  "1h": 60 * 60,
  "4h": 4 * 60 * 60,
  "1d": 24 * 60 * 60,
};

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  amount?: number;
};

export type ContractDetail = {
  symbol: string;
  displayNameEn: string;
  baseCoin: string;
  quoteCoin: string;
  settleCoin: string;
  futureType: number;
  state: number;
  type: number;
  isNew: boolean;
  isHot: boolean;
  maxLeverage: number;
  minLeverage: number;
  priceScale: number;
  priceUnit: number;
  createTime: number;
  apiAllowed: boolean;
};

export type Ticker = {
  symbol: string;
  lastPrice: number;
  bid1: number;
  ask1: number;
  volume24: number;
  amount24: number;
  high24Price: number;
  lower24Price: number;
  riseFallRate: number;
  riseFallValue: number;
  fundingRate: number;
  fairPrice: number;
  indexPrice: number;
  timestamp: number;
};

export type Listing = {
  symbol: string;
  displayName: string;
  baseCoin: string;
  quoteCoin: string;
  settleCoin: string;
  lastPrice: number;
  change24h: number;
  volume24: number;
  amount24: number;
  high24: number;
  low24: number;
  fundingRate: number;
  isNew: boolean;
  isHot: boolean;
  maxLeverage: number;
  priceScale: number;
  createTime: number;
  bias: Direction | null;
  confidence: number | null;
};

export type Signal = {
  id: string;
  symbol: string;
  displayName: string;
  direction: Direction;
  timeframe: Timeframe;
  entry: number;
  entryLow: number;
  entryHigh: number;
  tp1: number;
  tp2: number;
  tp3: number;
  sl: number;
  tp1Pct: number;
  tp2Pct: number;
  tp3Pct: number;
  slPct: number;
  rr: number;
  confidence: number;
  leverageMin: number;
  leverageMax: number;
  leverage?: number;
  liquidationPrice?: number;
  slBeyondLiquidation?: boolean;
  closePrice?: number | null;
  exitPrice?: number | null;
  closedAt?: string | null;
  leveragedPnlPct?: number;
  feePct?: number;
  candleTime?: number;
  lastCheckedAt?: string | null;
  result?: "WIN" | "LOSS" | null;
  closeReason?: string | null;
  reasons: string[];
  tags?: string[];
  score?: number;
  riskReward?: string;
  factorBreakdown?: {
    momentum: number;
    trend: number;
    volume: number;
    volatility: number;
    liquidity: number;
    whaleFlow: number;
    higherTimeframe: number;
  };
  indicators: {
    ema9: number;
    ema21: number;
    ema50: number;
    rsi14: number;
    macd: number;
    macdSignal: number;
    macdHist: number;
    atr14: number;
    volumeRatio: number;
  };
  lastPrice: number;
  fundingRate: number;
  change24h: number;
  priceScale: number;
  timestamp: string;
  source: DataSource;
  status?: SignalStatus;
  grade?: SignalGrade;
  confluence?: number;
  currentPrice?: number;
  hitPrice?: number | null;
  pnlPercent?: number;
  tp1HitAt?: string | null;
  tp2HitAt?: string | null;
  tp3HitAt?: string | null;
  slHitAt?: string | null;
  createdAt?: string;
  origin?: string;
  candles?: Candle[];
  chartSource?: DataSource;
  amount24?: number;
  volume24?: number;
  range24h?: number;
  activityScore?: number;
  highVolume?: boolean;
  fastMover?: boolean;
  volumeSurge?: boolean;
};

export type SignalEvent = {
  id: string;
  signalId: string;
  eventType: string;
  status: SignalStatus;
  hitPrice: number | null;
  pnlPercent: number | null;
  createdAt: string;
};

export type HistorySummary = {
  total: number;
  active: number;
  closed: number;
  tpHits: number;
  tp1Hits: number;
  tp2Hits: number;
  tp3Hits: number;
  slHits: number;
  hitRate: number;
  winRate: number;
  cumulativePnl: number;
  cumulativeLeveragedPnl: number;
};

export type SourceMeta = {
  source: DataSource;
  fetchedAt: string;
  stale: boolean;
  error: string | null;
  live: boolean;
};

export type MarketOverview = {
  pairsDetected: number;
  usdtPerpetuals: number;
  bullish: number;
  bearish: number;
  unchanged: number;
  bullishRatio: number;
  topGainer: { symbol: string; change24h: number; lastPrice: number } | null;
  topLoser: { symbol: string; change24h: number; lastPrice: number } | null;
  lastUpdated: string;
};
