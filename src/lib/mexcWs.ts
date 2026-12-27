export const MEXC_FUTURES_WS = "wss://contract.mexc.com/edge";

export type WsTickerPatch = {
  symbol: string;
  lastPrice?: number;
  change24h?: number;
  amount24?: number;
  holdVol?: number;
  fundingRate?: number;
  timestamp?: number;
};

export type MexcWsStatus = "connecting" | "live" | "reconnecting" | "fallback" | "closed";

export function subscribeTickersMessage() {
  return JSON.stringify({ method: "sub.tickers", param: {}, gzip: false });
}

export function subscribeKlineMessage(symbol: string, interval: string) {
  return JSON.stringify({ method: "sub.kline", param: { symbol, interval }, gzip: false });
}

export function pingMessage() {
  return JSON.stringify({ method: "ping" });
}

export function parseMexcWsPayload(raw: unknown): { channel: string; tickers: WsTickerPatch[]; kline?: Record<string, unknown> } {
  const payload = typeof raw === "string" ? safeJson(raw) : raw;
  if (!payload || typeof payload !== "object") return { channel: "", tickers: [] };
  const row = payload as { channel?: string; data?: unknown; symbol?: string };
  const channel = String(row.channel || "");
  if (channel === "pong" || channel === "rs.sub.tickers") return { channel, tickers: [] };
  if (channel === "push.tickers" && Array.isArray(row.data)) {
    return {
      channel,
      tickers: row.data
        .map((item) => normalizeTicker(item))
        .filter((item): item is WsTickerPatch => Boolean(item?.symbol)),
    };
  }
  if (channel === "push.ticker") {
    const ticker = normalizeTicker(row.data ?? row);
    return { channel, tickers: ticker ? [ticker] : [] };
  }
  if (channel === "push.kline" && row.data && typeof row.data === "object") {
    return { channel, tickers: [], kline: row.data as Record<string, unknown> };
  }
  return { channel, tickers: [] };
}

function safeJson(raw: string) {
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function normalizeTicker(input: unknown): WsTickerPatch | null {
  if (!input || typeof input !== "object") return null;
  const row = input as Record<string, unknown>;
  const symbol = String(row.symbol || "");
  if (!symbol) return null;
  return {
    symbol,
    lastPrice: finite(row.lastPrice),
    change24h: finite(row.riseFallRate),
    amount24: finite(row.amount24),
    holdVol: finite(row.holdVol),
    fundingRate: finite(row.fundingRate),
    timestamp: finite(row.timestamp),
  };
}

function finite(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

export function nextReconnectDelay(attempt: number) {
  return Math.min(15_000, 800 * 2 ** Math.max(0, attempt));
}
