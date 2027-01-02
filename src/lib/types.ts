export type Timeframe = "5m" | "15m" | "1h" | "4h" | "1d";
export type ChartTimeframe = "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d";
export type Direction = "LONG" | "SHORT";
export type DataSource = "live" | "cached" | "fallback";
export type MetricKind = "exchange" | "inferred";
export type SignalStatus = "ACTIVE" | "OPEN" | "TP1_HIT" | "TP2_HIT" | "TP3_HIT" | "TP_HIT" | "SL_HIT" | "CLOSED" | "TIME_CLOSE" | "CANCELLED";
export type SignalGrade = "A+" | "A" | "B+";
export type TrendDirection = "BULLISH" | "BEARISH" | "NEUTRAL";
export type DisplaySignalStatus = "ACTIVE" | "TP HIT" | "SL HIT" | "CANCELLED";

export const TIMEFRAMES: Timeframe[] = ["5m", "15m", "1h", "4h", "1d"];
export const CHART_TIMEFRAMES: ChartTimeframe[] = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"];

export const MEXC_INTERVAL: Record<ChartTimeframe, string> = {
  "1m": "Min1",
  "5m": "Min5",
  "15m": "Min15",
  "30m": "Min30",
  "1h": "Min60",
  "4h": "Hour4",
  "1d": "Day1",
};

export const TIMEFRAME_SECONDS: Record<ChartTimeframe, number> = {
  "1m": 60,
  "5m": 5 * 60,
  "15m": 15 * 60,
  "30m": 30 * 60,
  "1h": 60 * 60,
  "4h": 4 * 60 * 60,
  "1d": 24 * 60 * 60,
};

export const EXPECTED_DURATION: Record<Timeframe, string> = {
  "5m": "15–60 minutes",
  "15m": "1–4 hours",
  "1h": "4–12 hours",
  "4h": "1–3 days",
  "1d": "3–10 days",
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
  contractSize?: number;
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
  holdVol?: number;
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
  holdVol: number;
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
  finalResult?: string | null;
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
    ema200?: number;
    rsi14: number;
    macd: number;
    macdSignal: number;
    macdHist: number;
    atr14: number;
    volumeRatio: number;
    adx14?: number;
    vwap?: number;
    bbUpper?: number;
    bbMiddle?: number;
    bbLower?: number;
    stochRsiK?: number;
    stochRsiD?: number;
    supertrend?: number;
    supertrendDir?: 1 | -1;
    fib236?: number;
    fib382?: number;
    fib500?: number;
    fib618?: number;
    fib786?: number;
    support?: number;
    resistance?: number;
    volumePoc?: number;
  };
  recommendedLeverage?: number;
  expectedDuration?: string;
  trendDirection?: TrendDirection;
  analysis?: string;
  displayStatus?: DisplaySignalStatus;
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

export type DataStamp = {
  kind: MetricKind;
  source: string;
  fetchedAt: string;
};

export type ScannerRow = {
  symbol: string;
  lastPrice: number;
  change24h: number;
  amount24: number;
  holdVol: number;
  fundingRate: number;
  high24: number;
  low24: number;
  rangePct: number;
  volumeChangePct: number | null;
  priceScale: number;
};

export type ScannerSnapshot = {
  usdtPerpetuals: number;
  pairsDetected: number;
  highVolume: ScannerRow[];
  volumeSpikes: ScannerRow[];
  topGainers: ScannerRow[];
  topLosers: ScannerRow[];
  suddenMoves: ScannerRow[];
  volatility: ScannerRow[];
  lastUpdated: string;
  stamp: DataStamp;
};

export type WhaleAlert = {
  id: string;
  symbol: string;
  kind: "large_deal" | "unusual_volume" | "aggressive_flow" | "book_imbalance" | "accumulation" | "distribution" | "stop_hunt" | "liquidity_sweep";
  side: "buy" | "sell" | "neutral";
  title: string;
  detail: string;
  notional?: number;
  stamp: DataStamp;
};

export type WhaleSnapshot = {
  alerts: WhaleAlert[];
  lastUpdated: string;
  stamp: DataStamp;
};

export type DerivativesRow = {
  symbol: string;
  lastPrice: number;
  holdVol: number;
  holdVolChangePct: number | null;
  fundingRate: number;
  longPct: number | null;
  shortPct: number | null;
  longShortRatio: number | null;
  sentimentStamp: DataStamp;
  liquidationZones: Array<{ leverage: number; longLiq: number; shortLiq: number }>;
  squeeze: "long_squeeze_risk" | "short_squeeze_risk" | null;
  squeezeNote: string | null;
};

export type DerivativesSnapshot = {
  rows: DerivativesRow[];
  lastUpdated: string;
  oiStamp: DataStamp;
  fundingStamp: DataStamp;
};

export type AnalystReport = {
  btc: { symbol: string; lastPrice: number; change24h: number; trend: TrendDirection; rsi: number | null };
  eth: { symbol: string; lastPrice: number; change24h: number; trend: TrendDirection; rsi: number | null };
  cryptoDirection: TrendDirection;
  altcoinCondition: string;
  btcAltCorrelation: number | null;
  correlationNote: string;
  reversal: string | null;
  breakout: string | null;
  volumeConfirmation: string;
  structure: string;
  bullishScenario: string;
  bearishScenario: string;
  lastUpdated: string;
  stamp: DataStamp;
};

export type DashboardAlert = {
  id: string;
  title: string;
  detail: string;
  stamp: DataStamp;
};

export type DashboardSnapshot = {
  totalActiveSignals: number;
  activeLong: number;
  activeShort: number;
  tpHits: number;
  slHits: number;
  winRate: number;
  topVolume: ScannerRow[];
  topPerforming: Array<{ id: string; symbol: string; direction: Direction; pnlPercent: number; status: string }>;
  sentiment: { bullishRatio: number; longPct: number | null; shortPct: number | null; stamp: DataStamp };
  whaleActivity: WhaleAlert[];
  btcPrice: number | null;
  ethPrice: number | null;
  recentAlerts: DashboardAlert[];
  lastUpdated: string;
  stamp: DataStamp;
};
