import { readCache, withInflight, writeCache } from "./cache";
import type { Candle, ContractDetail, DataSource, SourceMeta, Ticker, Timeframe } from "./types";
import { MEXC_INTERVAL } from "./types";

const BASE = "https://contract.mexc.com";
const DETAIL_TTL = 5 * 60_000;
const TICKER_TTL = 8_000;
const KLINE_TTL: Record<Timeframe, number> = {
  "15m": 12_000,
  "1h": 25_000,
  "4h": 60_000,
  "1d": 120_000,
};

type MexcEnvelope<T> = { success?: boolean; code?: number; data?: T };

async function fetchJson<T>(url: string, timeoutMs = 12_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "MEXC-Futures-Signals/1.0" },
      cache: "no-store",
    });
    if (!res.ok) {
      throw new Error(`MEXC HTTP ${res.status} for ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchWithRetry<T>(url: string): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await fetchJson<T>(url);
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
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
    throw new Error(message);
  }
}

export async function getContractDetails() {
  return loadCached("details", DETAIL_TTL, async () => {
    const json = await fetchWithRetry<MexcEnvelope<ContractDetail[]>>(`${BASE}/api/v1/contract/detail`);
    if (!json?.data || !Array.isArray(json.data)) {
      throw new Error("MEXC contract detail returned no data");
    }
    return json.data;
  });
}

export async function getTickers() {
  return loadCached("tickers", TICKER_TTL, async () => {
    const json = await fetchWithRetry<MexcEnvelope<Ticker[]>>(`${BASE}/api/v1/contract/ticker`);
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

export async function getKlines(symbol: string, timeframe: Timeframe) {
  const key = `kline:${symbol}:${timeframe}`;
  return loadCached(key, KLINE_TTL[timeframe], async () => {
    const interval = MEXC_INTERVAL[timeframe];
    const url = `${BASE}/api/v1/contract/kline/${encodeURIComponent(symbol)}?interval=${interval}`;
    const json = await fetchWithRetry<MexcEnvelope<KlinePayload>>(url);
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
