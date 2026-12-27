import { getContractDetails, getKlines, getRecentDeals, getTickers } from "./mexc";
import { stampFromMeta } from "./scanner";
import { buildLiquidationHeatmap, type LiquidationHeatmap } from "./liquidationHeatmap";
import { analyzeMarketStructure, STRUCTURE_TIMEFRAMES, type MarketStructureSnapshot } from "./marketStructure";
import { buildVolumeDeltaSnapshot, type VolumeDeltaSnapshot } from "./volumeDelta";
import type { ChartTimeframe, SourceMeta } from "./types";

const SYMBOL_RE = /^[A-Z0-9]+_[A-Z0-9]+$/;

export function normalizeIntelSymbol(raw: string | null | undefined) {
  const symbol = String(raw || "BTC_USDT").trim().toUpperCase();
  if (!SYMBOL_RE.test(symbol)) {
    throw new Error("symbol must look like BTC_USDT");
  }
  return symbol;
}

export function normalizeStructureTimeframe(raw: string | null | undefined): ChartTimeframe {
  const tf = String(raw || "1h") as ChartTimeframe;
  return STRUCTURE_TIMEFRAMES.includes(tf) ? tf : "1h";
}

async function liveContractContext(symbol: string) {
  const [tickers, details] = await Promise.all([getTickers(), getContractDetails()]);
  const ticker = tickers.data.find((item) => item.symbol === symbol);
  if (!ticker || !Number.isFinite(ticker.lastPrice) || ticker.lastPrice <= 0) {
    throw new Error(`MEXC ticker returned no live price for ${symbol}`);
  }
  const detail = details.data.find((item) => item.symbol === symbol);
  const contractSize = Number(detail?.contractSize ?? 1) || 1;
  const markPrice = Number(ticker.fairPrice) > 0 ? Number(ticker.fairPrice) : ticker.lastPrice;
  return { ticker, tickersMeta: tickers.meta, detailsMeta: details.meta, contractSize, markPrice };
}

function worseMeta(a: SourceMeta, b: SourceMeta): SourceMeta {
  const rank = { live: 0, cached: 1, fallback: 2 };
  return rank[a.source] >= rank[b.source] ? a : b;
}

export async function loadLiquidationHeatmap(symbolRaw?: string | null): Promise<{
  heatmap: LiquidationHeatmap;
  meta: SourceMeta;
}> {
  const symbol = normalizeIntelSymbol(symbolRaw);
  const ctx = await liveContractContext(symbol);
  const klines = await getKlines(symbol, "1h", 80);
  const meta = worseMeta(ctx.tickersMeta, klines.meta);
  return {
    heatmap: buildLiquidationHeatmap({
      symbol,
      lastPrice: ctx.ticker.lastPrice,
      markPrice: ctx.markPrice,
      holdVol: Number(ctx.ticker.holdVol ?? 0),
      contractSize: ctx.contractSize,
      candles: klines.data,
      fetchedAt: meta.fetchedAt,
      priceSource: stampFromMeta(ctx.tickersMeta, "MEXC lastPrice and fairPrice").source,
      oiSource: stampFromMeta(ctx.tickersMeta, "MEXC holdVol open interest").source,
    }),
    meta,
  };
}

export async function loadVolumeDelta(symbolRaw?: string | null): Promise<{
  volumeDelta: VolumeDeltaSnapshot;
  meta: SourceMeta;
}> {
  const symbol = normalizeIntelSymbol(symbolRaw);
  const ctx = await liveContractContext(symbol);
  const [deals, klines] = await Promise.all([
    getRecentDeals(symbol, ctx.contractSize),
    getKlines(symbol, "15m", 40),
  ]);
  const meta = worseMeta(ctx.tickersMeta, klines.meta);
  return {
    volumeDelta: buildVolumeDeltaSnapshot({
      symbol,
      deals,
      candles: klines.data,
      timeframe: "15m",
      fetchedAt: meta.fetchedAt,
      dealSource: stampFromMeta(ctx.tickersMeta, "MEXC Futures contract deals").source,
      candleSource:
        "Candle taker buy/sell volume is inferred by bucketing live MEXC deals into 15m windows. MEXC klines do not publish a separate taker-buy field.",
    }),
    meta,
  };
}

export async function loadMarketStructure(
  symbolRaw?: string | null,
  timeframeRaw?: string | null,
): Promise<{ structure: MarketStructureSnapshot; meta: SourceMeta }> {
  const symbol = normalizeIntelSymbol(symbolRaw);
  const timeframe = normalizeStructureTimeframe(timeframeRaw);
  const klines = await getKlines(symbol, timeframe, 180);
  return {
    structure: analyzeMarketStructure({
      symbol,
      timeframe,
      candles: klines.data,
      fetchedAt: klines.meta.fetchedAt,
      source: `Inferred from closed MEXC Futures ${timeframe} klines · ${
        klines.meta.source === "live" ? "Live MEXC REST" : klines.meta.source === "cached" ? "Cached MEXC REST" : "Fallback MEXC cache"
      }`,
    }),
    meta: klines.meta,
  };
}
