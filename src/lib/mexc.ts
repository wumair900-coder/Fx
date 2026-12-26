import { readCache, readDiskCache, withInflight, writeCache } from "./cache";
import type { Candle, ContractDetail, DataSource, SourceMeta, Ticker, Timeframe } from "./types";
import { MEXC_INTERVAL, TIMEFRAME_SECONDS } from "./types";

const BASES = ["https://api.mexc.com", "https://contract.mexc.com", "https://futures.mexc.com"];
const DETAIL_TTL = 5 * 60_000;
const TICKER_TTL = 8_000;
const KLINE_TTL: Record<Timeframe, number> = {
  "5m": 8_000,
  "15m": 12_000,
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
    return json.data;
  });
}

export async function getTickers() {
  return loadCached("tickers", TICKER_TTL, async () => {
    const json = await fetchWithRetry<MexcEnvelope<Ticker[]>>("/api/v1/contract/ticker");
    if (!json?.data || !Array.isArray(json.data)) {
      throw new Error("MEXC ticker returned no data");
    }
    return json.data;
  });
}

type KlinePayload = {
  time: number[];
  open: number[];
  close: number[];
  high: number[];
  low: number[];
  vol: number[];
};

export async function getMinuteKlines(symbol: string, startUnix: number, endUnix = Math.floor(Date.now() / 1000)) {
  const start = Math.max(0, Math.floor(startUnix));
  const end = Math.max(start + 60, Math.floor(endUnix));
  const key = `kline1m:${symbol}:${start}:${end}`;
  return loadCached(key, 8_000, async () => {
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

export async function getKlines(symbol: string, timeframe: Timeframe, bars = 300) {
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
