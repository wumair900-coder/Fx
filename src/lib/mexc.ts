import { readCache, readDiskCache, withInflight, writeCache } from "./cache";
import type { Candle, ChartTimeframe, ContractDetail, DataSource, SourceMeta, Ticker } from "./types";
import { MEXC_INTERVAL, TIMEFRAME_SECONDS } from "./types";

const BASES = ["https://api.mexc.com", "https://contract.mexc.com", "https://futures.mexc.com"];
const DETAIL_TTL = 5 * 60_000;
const TICKER_TTL = 8_000;
const KLINE_TTL: Record<ChartTimeframe, number> = {
  "1m": 4_000,
  "5m": 8_000,
  "15m": 12_000,
  "30m": 18_000,
  "1h": 25_000,
  "4h": 60_000,
  "1d": 120_000,
};
const REQUEST_HEADERS = {
  Accept: "application/json",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Origin: "https://www.mexc.com",
  Referer: "https://www.mexc.com/",
};

type MexcEnvelope<T> = { success?: boolean; code?: number; data?: T; message?: string };

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJson<T>(url: string, timeoutMs = 6_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: REQUEST_HEADERS,
      cache: "no-store",
    });
    if (res.status === 429) {
      throw new Error(`MEXC HTTP 429 for ${url}`);
    }
    if (!res.ok) {
      throw new Error(`MEXC HTTP ${res.status} for ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithRetry<T>(path: string): Promise<T> {
  let lastError: unknown;
  for (const base of BASES) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await fetchJson<T>(`${base}${path}`);
      } catch (error) {
        lastError = error;
        const message = error instanceof Error ? error.message : "";
        await sleep(message.includes("429") ? 450 * (attempt + 1) : 180 * (attempt + 1));
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("MEXC request failed");
}

function meta(source: DataSource, fetchedAt: number, error: string | null): SourceMeta {
  return {
    source,
    fetchedAt: new Date(fetchedAt).toISOString(),
    stale: source !== "live",
    error,
    live: source === "live",
  };
}

async function loadCached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>,
): Promise<{ data: T; meta: SourceMeta }> {
  const cached = readCache<T>(key);
  if (cached?.fresh) {
    return { data: cached.value, meta: meta("cached", cached.storedAt, null) };
  }
  try {
    const data = await withInflight(key, loader);
    writeCache(key, data, ttlMs);
    return { data, meta: meta("live", Date.now(), null) };
  } catch (error) {
    const message = error instanceof Error ? error.message : "MEXC request failed";
    if (cached) {
      return { data: cached.value, meta: meta("fallback", cached.storedAt, message) };
    }
    const disk = await readDiskCache<T>(key);
    if (disk) {
      writeCache(key, disk.value, Math.min(ttlMs, 15_000));
      return { data: disk.value, meta: meta("fallback", disk.storedAt, message) };
    }
    throw new Error(message);
  }
}

export async function getContractDetails() {
  return loadCached("details", DETAIL_TTL, async () => {
    const json = await fetchWithRetry<MexcEnvelope<ContractDetail[]>>("/api/v1/contract/detail");
    if (!json?.data || !Array.isArray(json.data)) {
      throw new Error("MEXC contract detail returned no data");
    }
    return json.data.map((detail) => ({
      ...detail,
      contractSize: Number(detail.contractSize ?? 1) || 1,
    }));
  });
}

export async function getTickers() {
  return loadCached("tickers", TICKER_TTL, async () => {
    const json = await fetchWithRetry<MexcEnvelope<Ticker[]>>("/api/v1/contract/ticker");
    if (!json?.data || !Array.isArray(json.data)) {
      throw new Error("MEXC ticker returned no data");
    }
    return json.data.map((ticker) => ({
      ...ticker,
      lastPrice: Number(ticker.lastPrice),
      holdVol: Number(ticker.holdVol ?? 0),
      fundingRate: Number(ticker.fundingRate ?? 0),
      amount24: Number(ticker.amount24 ?? 0),
      volume24: Number(ticker.volume24 ?? 0),
      riseFallRate: Number(ticker.riseFallRate ?? 0),
    }));
  });
}

type KlinePayload = {
  time: number[];
  open: number[];
  close: number[];
  high: number[];
  low: number[];
  vol: number[];
  amount?: number[];
};

export async function getMinuteKlines(symbol: string, startSec: number, endSec = Math.floor(Date.now() / 1000)) {
  const start = Math.max(0, Math.floor(startSec));
  const end = Math.max(start + 60, Math.floor(endSec));
  const key = `kline1m:${symbol}:${start}:${end}`;
  return loadCached(key, 5_000, async () => {
    const path = `/api/v1/contract/kline/${encodeURIComponent(symbol)}?interval=Min1&start=${start}&end=${end}`;
    const json = await fetchWithRetry<MexcEnvelope<KlinePayload>>(path);
    const data = json?.data;
    if (!data?.time?.length) {
      throw new Error(`MEXC 1m kline returned no candles for ${symbol}`);
    }
    const candles: Candle[] = data.time.map((time, i) => ({
      time,
      open: Number(data.open[i]),
      high: Number(data.high[i]),
      low: Number(data.low[i]),
      close: Number(data.close[i]),
      volume: Number(data.vol[i]),
    }));
    return candles;
  });
}

export async function getKlines(symbol: string, timeframe: ChartTimeframe, bars = 300) {
  const window = Math.max(80, Math.min(500, bars));
  const key = `kline:${symbol}:${timeframe}:${window}`;
  return loadCached(key, KLINE_TTL[timeframe], async () => {
    const interval = MEXC_INTERVAL[timeframe];
    const end = Math.floor(Date.now() / 1000);
    const start = end - window * TIMEFRAME_SECONDS[timeframe];
    const path = `/api/v1/contract/kline/${encodeURIComponent(symbol)}?interval=${interval}&start=${start}&end=${end}`;
    const json = await fetchWithRetry<MexcEnvelope<KlinePayload>>(path);
    const data = json?.data;
    if (!data?.time?.length) {
      throw new Error(`MEXC kline returned no candles for ${symbol}`);
    }
    const candles: Candle[] = data.time.map((time, i) => ({
      time,
      open: Number(data.open[i]),
      high: Number(data.high[i]),
      low: Number(data.low[i]),
      close: Number(data.close[i]),
      volume: Number(data.vol[i]),
    }));
    return candles.filter(
      (c) =>
        Number.isFinite(c.time) &&
        Number.isFinite(c.open) &&
        Number.isFinite(c.high) &&
        Number.isFinite(c.low) &&
        Number.isFinite(c.close),
    );
  });
}

export async function getKlinesRange(symbol: string, timeframe: ChartTimeframe, startSec: number, endSec: number) {
  const step = TIMEFRAME_SECONDS[timeframe];
  const chunk = 500 * step;
  const byTime = new Map<number, Candle>();
  let cursor = Math.floor(startSec);
  const end = Math.floor(endSec);
  while (cursor < end) {
    const chunkEnd = Math.min(end, cursor + chunk);
    const path = `/api/v1/contract/kline/${encodeURIComponent(symbol)}?interval=${MEXC_INTERVAL[timeframe]}&start=${cursor}&end=${chunkEnd}`;
    const json = await fetchWithRetry<MexcEnvelope<KlinePayload>>(path);
    const data = json?.data;
    if (!data?.time?.length) {
      cursor = chunkEnd;
      continue;
    }
    for (let i = 0; i < data.time.length; i++) {
      const candle: Candle = {
        time: Number(data.time[i]),
        open: Number(data.open[i]),
        high: Number(data.high[i]),
        low: Number(data.low[i]),
        close: Number(data.close[i]),
        volume: Number(data.vol[i]),
        amount: Number(data.amount?.[i]),
      };
      if ([candle.time, candle.open, candle.high, candle.low, candle.close].every(Number.isFinite)) {
        byTime.set(candle.time, candle);
      }
    }
    cursor = chunkEnd;
  }
  const candles = [...byTime.values()].sort((a, b) => a.time - b.time);
  if (!candles.length) throw new Error(`MEXC returned no historical candles for ${symbol} ${timeframe}`);
  return candles;
}

export type OrderBookLevel = { price: number; volume: number };

export type OrderBookSnapshot = {
  bids: OrderBookLevel[];
  asks: OrderBookLevel[];
  bestBid: number;
  bestAsk: number;
  spreadPct: number;
  depthUsdt: number;
};

export type DealPrint = {
  price: number;
  volume: number;
  side: "buy" | "sell";
  notional: number;
  time: number;
};

export type WhaleFlow = {
  buyNotional: number;
  sellNotional: number;
  netNotional: number;
  largeDealRatio: number;
  largeBuyNotional: number;
  largeSellNotional: number;
};

function parseBookSide(raw: unknown): OrderBookLevel[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((level) => {
      if (Array.isArray(level)) return { price: Number(level[0]), volume: Number(level[1]) };
      if (level && typeof level === "object") {
        const row = level as { price?: unknown; p?: unknown; vol?: unknown; v?: unknown; quantity?: unknown };
        return { price: Number(row.price ?? row.p), volume: Number(row.vol ?? row.v ?? row.quantity) };
      }
      return { price: Number.NaN, volume: Number.NaN };
    })
    .filter((level) => Number.isFinite(level.price) && level.price > 0 && Number.isFinite(level.volume) && level.volume > 0);
}

async function contractSizeFor(symbol: string, fallback = 1) {
  try {
    const details = await getContractDetails();
    const size = Number(details.data.find((item) => item.symbol === symbol)?.contractSize ?? fallback);
    return size > 0 ? size : fallback;
  } catch {
    return fallback;
  }
}

export async function getOrderBook(symbol: string, contractSize?: number): Promise<OrderBookSnapshot> {
  const key = `depth:${symbol}`;
  const loaded = await loadCached(key, 4_000, async () => {
    const json = await fetchWithRetry<MexcEnvelope<{ bids?: unknown; asks?: unknown; data?: { bids?: unknown; asks?: unknown } }>>(
      `/api/v1/contract/depth/${encodeURIComponent(symbol)}`,
    );
    const book = json?.data;
    const bids = parseBookSide(book?.bids ?? book?.data?.bids);
    const asks = parseBookSide(book?.asks ?? book?.data?.asks);
    if (!bids.length || !asks.length) {
      throw new Error(`MEXC depth returned no bid/ask levels for ${symbol}`);
    }
    return { bids, asks };
  });
  const bids = loaded.data.bids;
  const asks = loaded.data.asks;
  const bestBid = bids[0].price;
  const bestAsk = asks[0].price;
  const mid = (bestBid + bestAsk) / 2;
  if (!(mid > 0) || bestAsk < bestBid) {
    throw new Error(`MEXC depth returned an invalid spread for ${symbol}`);
  }
  const size = (contractSize && contractSize > 0 ? contractSize : await contractSizeFor(symbol)) || 1;
  const depthUsdt =
    bids.slice(0, 10).reduce((sum, level) => sum + level.price * level.volume * size, 0) +
    asks.slice(0, 10).reduce((sum, level) => sum + level.price * level.volume * size, 0);
  return {
    bids,
    asks,
    bestBid,
    bestAsk,
    spreadPct: ((bestAsk - bestBid) / mid) * 100,
    depthUsdt,
  };
}

export async function getRecentDeals(symbol: string, contractSize?: number): Promise<DealPrint[]> {
  const size = (contractSize && contractSize > 0 ? contractSize : await contractSizeFor(symbol)) || 1;
  const key = `deals:${symbol}:${size}`;
  const loaded = await loadCached(key, 4_000, async () => {
    const json = await fetchWithRetry<MexcEnvelope<Array<Record<string, unknown>> | { data?: Array<Record<string, unknown>> }>>(
      `/api/v1/contract/deals/${encodeURIComponent(symbol)}`,
    );
    const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json?.data?.data) ? json.data.data : null;
    if (!rows?.length) throw new Error(`MEXC deals returned no prints for ${symbol}`);
    return rows
      .map((row) => {
        const price = Number(row.p ?? row.price);
        const volume = Number(row.v ?? row.vol ?? row.quantity);
        const sideRaw = row.T ?? row.side ?? row.S;
        const side: "buy" | "sell" = sideRaw === 1 || sideRaw === "1" || sideRaw === "buy" || sideRaw === "BUY" ? "buy" : "sell";
        const time = Number(row.t ?? row.time ?? 0);
        return { price, volume, side, notional: price * volume * size, time };
      })
      .filter((deal) => Number.isFinite(deal.price) && deal.price > 0 && Number.isFinite(deal.volume) && deal.volume > 0);
  });
  if (!loaded.data.length) throw new Error(`MEXC deals returned no usable prints for ${symbol}`);
  return loaded.data;
}

export function summarizeWhaleFlow(deals: DealPrint[], contractSize = 1): WhaleFlow {
  const size = contractSize > 0 ? contractSize : 1;
  const notionals = deals.map((deal) => deal.notional * size).sort((a, b) => a - b);
  const cutoff = notionals[Math.floor(notionals.length * 0.9)] ?? notionals[notionals.length - 1] ?? 0;
  let buyNotional = 0;
  let sellNotional = 0;
  let largeBuyNotional = 0;
  let largeSellNotional = 0;
  let largeCount = 0;
  for (const deal of deals) {
    const notional = deal.notional * size;
    if (deal.side === "buy") buyNotional += notional;
    else sellNotional += notional;
    if (notional >= cutoff && cutoff > 0) {
      largeCount += 1;
      if (deal.side === "buy") largeBuyNotional += notional;
      else largeSellNotional += notional;
    }
  }
  return {
    buyNotional,
    sellNotional,
    netNotional: buyNotional - sellNotional,
    largeDealRatio: deals.length ? largeCount / deals.length : 0,
    largeBuyNotional,
    largeSellNotional,
  };
}

export function isActiveUsdtPerpetual(detail: ContractDetail) {
  return (
    detail.state === 0 &&
    detail.type === 1 &&
    detail.futureType === 1 &&
    detail.quoteCoin === "USDT" &&
    detail.settleCoin === "USDT"
  );
}

export function isActiveContract(detail: ContractDetail) {
  return detail.state === 0 && detail.type === 1 && detail.futureType === 1;
}
