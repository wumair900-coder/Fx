"use client";

import { useEffect, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle, Signal, Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

type Props = {
  symbol: string;
  timeframe: Timeframe;
  onTimeframe: (tf: Timeframe) => void;
  signal?: Pick<Signal, "entry" | "tp1" | "tp2" | "tp3" | "sl" | "direction"> | null;
};

export default function CandlestickChart({ symbol, timeframe, onTimeframe, signal }: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);
  const [status, setStatus] = useState("Loading chart…");
  const [source, setSource] = useState("—");

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    try {
    const chart = createChart(host, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: "#0d1116" },
        textColor: "#848e9c",
        fontFamily: "IBM Plex Sans, sans-serif",
      },
      grid: {
        vertLines: { color: "#1b222b" },
        horzLines: { color: "#1b222b" },
      },
      crosshair: { mode: CrosshairMode.Normal },
      rightPriceScale: { borderColor: "#2a313c" },
      timeScale: { borderColor: "#2a313c", timeVisible: true, secondsVisible: false },
    });
    const candles = chart.addSeries(CandlestickSeries, {
      upColor: "#0ecb81",
      downColor: "#f6465d",
      borderVisible: false,
      wickUpColor: "#0ecb81",
      wickDownColor: "#f6465d",
    });
    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: "volume" },
      priceScaleId: "volume",
    });
    chart.priceScale("volume").applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });
    chartRef.current = chart;
    candleRef.current = candles;
    volumeRef.current = volume;
    return () => {
      chart.remove();
      chartRef.current = null;
      candleRef.current = null;
      volumeRef.current = null;
    };
    } catch {
      chartRef.current = null;
      candleRef.current = null;
      volumeRef.current = null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch(`/api/klines?symbol=${encodeURIComponent(symbol)}&tf=${timeframe}`, {
          cache: "no-store",
        });
        const text = await res.text();
        let json: { error?: string; candles?: Candle[]; meta?: { source?: string } } = {};
        try {
          json = JSON.parse(text) as typeof json;
        } catch {
          if (!cancelled) setStatus("Chart data unavailable");
          return;
        }
        if (cancelled) return;
        if (!res.ok) {
          setStatus(json.error || "Chart data unavailable");
          return;
        }
        const candles: Candle[] = json.candles || [];
        candleRef.current?.setData(
          candles.map((c) => ({
            time: c.time as UTCTimestamp,
            open: c.open,
            high: c.high,
            low: c.low,
            close: c.close,
          })),
        );
        volumeRef.current?.setData(
          candles.map((c) => ({
            time: c.time as UTCTimestamp,
            value: c.volume,
            color: c.close >= c.open ? "rgba(14,203,129,0.35)" : "rgba(246,70,93,0.35)",
          })),
        );
        chartRef.current?.timeScale().fitContent();
        setSource(json.meta?.source === "live" ? "Live MEXC" : json.meta?.source === "cached" ? "Cached MEXC" : "Fallback cache");
        setStatus(`${candles.length} candles`);
      } catch {
        if (!cancelled) setStatus("Chart request failed");
      }
    }
    load();
    const timer = setInterval(load, 12_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [symbol, timeframe]);

  useEffect(() => {
    const series = candleRef.current;
    if (!series) return;
    for (const line of linesRef.current) series.removePriceLine(line);
    linesRef.current = [];
    if (!signal) return;
    const specs = [
      { price: signal.entry, color: "#f0b90b", title: "Entry" },
      { price: signal.tp1, color: "#0ecb81", title: "TP1" },
      { price: signal.tp2, color: "#3ddc97", title: "TP2" },
      { price: signal.tp3, color: "#7dffc3", title: "TP3" },
      { price: signal.sl, color: "#f6465d", title: "SL" },
    ];
    linesRef.current = specs.map((spec) =>
      series.createPriceLine({
        price: spec.price,
        color: spec.color,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: spec.title,
      }),
    );
  }, [signal, symbol, timeframe]);

  return (
    <div>
      <div className="chart-toolbar">
        <div className="tf">
          {TIMEFRAMES.map((tf) => (
            <button key={tf} className={tf === timeframe ? "active" : ""} onClick={() => onTimeframe(tf)} type="button">
              {tf}
            </button>
          ))}
        </div>
        <span className="num">
          {symbol} · {status} · {source}
        </span>
      </div>
      <div className="chart-wrap" ref={hostRef} />
    </div>
  );
}
