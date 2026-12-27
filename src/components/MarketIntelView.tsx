"use client";

import { useEffect, useMemo, useState } from "react";
import LiquidationHeatmapPanel from "./LiquidationHeatmapPanel";
import MarketStructurePanel from "./MarketStructurePanel";
import VolumeDeltaPanel from "./VolumeDeltaPanel";
import type { LiquidationHeatmap } from "@/lib/liquidationHeatmap";
import type { MarketStructureSnapshot } from "@/lib/marketStructure";
import type { VolumeDeltaSnapshot } from "@/lib/volumeDelta";
import type { ChartTimeframe, Listing } from "@/lib/types";

async function loadCoinList(): Promise<Listing[]> {
  const res = await fetch("/api/market?scope=usdt", { cache: "no-store" });
  const json = await readJson<{ listings?: Listing[]; error?: string }>(res);
  if (!res.ok) throw new Error(json.error || "Listings unavailable");
  return json.listings ?? [];
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(res.ok ? "Unexpected server response" : `Request failed (${res.status})`);
  }
}

async function fetchIntel(symbol: string, timeframe: ChartTimeframe) {
  const query = `symbol=${encodeURIComponent(symbol)}`;
  const [heatRes, deltaRes, structureRes] = await Promise.all([
    fetch(`/api/intel/liquidation-heatmap?${query}`, { cache: "no-store" }),
    fetch(`/api/intel/volume-delta?${query}`, { cache: "no-store" }),
    fetch(`/api/intel/market-structure?${query}&tf=${timeframe}`, { cache: "no-store" }),
  ]);
  const heatJson = await readJson<{ heatmap?: LiquidationHeatmap | null; error?: string }>(heatRes);
  const deltaJson = await readJson<{ volumeDelta?: VolumeDeltaSnapshot | null; error?: string }>(deltaRes);
  const structureJson = await readJson<{ structure?: MarketStructureSnapshot | null; error?: string }>(structureRes);
  if (!heatRes.ok || !heatJson.heatmap) throw new Error(heatJson.error || "Liquidation heatmap unavailable");
  if (!deltaRes.ok || !deltaJson.volumeDelta) throw new Error(deltaJson.error || "Volume delta unavailable");
  if (!structureRes.ok || !structureJson.structure) throw new Error(structureJson.error || "Market structure unavailable");
  return {
    heatmap: heatJson.heatmap,
    delta: deltaJson.volumeDelta,
    structure: structureJson.structure,
  };
}

export default function MarketIntelView({
  listings: initialListings = [],
  preferredSymbol,
}: {
  listings?: Listing[];
  preferredSymbol?: string | null;
}) {
  const [listings, setListings] = useState<Listing[]>(initialListings);
  const coins = useMemo(() => {
    const preferred = ["BTC_USDT", "ETH_USDT"];
    const ranked = [...listings].sort((a, b) => b.amount24 - a.amount24).map((item) => item.symbol);
    return [...new Set([...preferred, ...ranked])].slice(0, 16);
  }, [listings]);
  const [symbol, setSymbol] = useState(preferredSymbol || "BTC_USDT");
  const [timeframe, setTimeframe] = useState<ChartTimeframe>("1h");
  const [heatmap, setHeatmap] = useState<LiquidationHeatmap | null>(null);
  const [delta, setDelta] = useState<VolumeDeltaSnapshot | null>(null);
  const [structure, setStructure] = useState<MarketStructureSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadCoinList()
      .then(setListings)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const apply = () => {
      fetchIntel(symbol, timeframe)
        .then((payload) => {
          if (cancelled) return;
          setHeatmap(payload.heatmap);
          setDelta(payload.delta);
          setStructure(payload.structure);
          setError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : "Market intel unavailable");
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    apply();
    const timer = window.setInterval(apply, 30_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [symbol, timeframe]);

  const listing = listings.find((item) => item.symbol === symbol);
  const priceScale = listing?.priceScale ?? 2;

  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Market Intel</h2>
          <p>
            Liquidation heatmap, volume delta, and market structure from official MEXC Futures data. Estimated models
            are labeled and never presented as guaranteed outcomes.
          </p>
        </div>
      </div>
      <div className="chart-picker intel-picker">
        <label className="chart-select-label">
          Coin
          <select
            value={symbol}
            onChange={(event) => {
              setSymbol(event.target.value);
              setHeatmap(null);
              setDelta(null);
              setStructure(null);
              setLoading(true);
            }}
          >
            {coins.map((item) => (
              <option key={item} value={item}>{item.replace("_", "")}</option>
            ))}
            {!coins.includes(symbol) ? <option value={symbol}>{symbol.replace("_", "")}</option> : null}
          </select>
        </label>
        <div className="chart-pills">
          {coins.slice(0, 8).map((item) => (
            <button
              key={item}
              className={`pill ${symbol === item ? "cached" : ""}`}
              type="button"
              onClick={() => {
                setSymbol(item);
                setHeatmap(null);
                setDelta(null);
                setStructure(null);
                setLoading(true);
              }}
            >
              {item.replace("_", "")}
            </button>
          ))}
        </div>
      </div>
      {error ? <div className="error-banner">{error}. Live MEXC data is never replaced with invented prices.</div> : null}
      {loading && !heatmap && !delta && !structure ? <div className="loading">Loading live Market Intel from MEXC…</div> : null}
      <div className="intel-list">
        <LiquidationHeatmapPanel heatmap={heatmap} priceScale={priceScale} />
        <VolumeDeltaPanel delta={delta} />
        <MarketStructurePanel
          structure={structure}
          timeframe={timeframe}
          onTimeframe={(tf) => {
            setTimeframe(tf);
            setStructure(null);
            setLoading(true);
          }}
          priceScale={priceScale}
        />
      </div>
    </>
  );
}
