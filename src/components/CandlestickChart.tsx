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

const EMPTY_CANDLES: Candle[] = [];

type Props = {
  symbol: string;
  timeframe: Timeframe;
  onTimeframe: (tf: Timeframe) => void;
  signal?: Pick<Signal, "entry" | "tp1" | "tp2" | "tp3" | "sl" | "direction" | "currentPrice" | "lastPrice"> | null;
  initialCandles?: Candle[];
  height?: number;
  onFullChart?: () => void;
};

function toCandlePoint(candle: Candle) {
  return {
    time: candle.time as UTCTimestamp,
    open: candle.open,
    high: candle.high,
    low: candle.low,
    close: candle.close,
  };
}

function toVolumePoint(candle: Candle) {
  return {
    time: candle.time as UTCTimestamp,
    value: candle.volume,
    color: candle.close >= candle.open ? "rgba(14,203,129,0.35)" : "rgba(246,70,93,0.35)",
  };
}

export default function CandlestickChart({
  symbol,
  timeframe,
  onTimeframe,
  signal,
  initialCandles = EMPTY_CANDLES,
  height = 220,
  onFullChart,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);
  const candlesRef = useRef<Candle[]>(initialCandles);
  const [status, setStatus] = useState(initialCandles.length ? `${initialCandles.length} candles` : "Loading chart…");
  const [source, setSource] = useState(initialCandles.length ? "Live MEXC" : "—");
  const [livePrice, setLivePrice] = useState(signal?.currentPrice ?? signal?.lastPrice ?? initialCandles.at(-1)?.close ?? 0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let chart: IChartApi | null = null;
    const resize = () => {
      if (!chart || !host) return;
      const width = Math.max(host.clientWidth, 1);
      const nextHeight = Math.max(host.clientHeight, height);
      chart.applyOptions({ width, height: nextHeight });
    };
    try {
      chart = createChart(host, {
        width: Math.max(host.clientWidth, 280),
        height,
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
      resize();
      const observer = new ResizeObserver(() => resize());
      observer.observe(host);
      window.addEventListener("resize", resize);
      return () => {
        observer.disconnect();
        window.removeEventListener("resize", resize);
        chart?.remove();
        chartRef.current = null;
        candleRef.current = null;
        volumeRef.current = null;
      };
    } catch {
      chartRef.current = null;
      candleRef.current = null;
      volumeRef.current = null;
    }
  }, [height]);

  useEffect(() => {
    let cancelled = false;

    function paint(candles: Candle[], nextSource: string) {
      if (!candleRef.current || !volumeRef.current || !candles.length) return false;
      candlesRef.current = candles;
      candleRef.current.setData(candles.map(toCandlePoint));
      volumeRef.current.setData(candles.map(toVolumePoint));
      chartRef.current?.timeScale().fitContent();
      const last = candles[candles.length - 1];
      setLivePrice(signal?.currentPrice ?? signal?.lastPrice ?? last.close);
      setSource(nextSource);
      setStatus(`${candles.length} candles`);
      setFailed(false);
      return true;
    }

    const seed = window.setTimeout(() => {
      if (!cancelled && initialCandles.length) paint(initialCandles, "Live MEXC");
      if (!cancelled && !chartRef.current) {
        setFailed(true);
        setStatus("Chart failed to start");
      }
    }, 0);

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
          if (!cancelled && !candlesRef.current.length) setStatus("Chart data unavailable");
          return;
        }
        if (cancelled) return;
        const candles = json.candles || [];
        if (!res.ok || !candles.length) {
          if (!candlesRef.current.length) setStatus(json.error || "Chart data unavailable");
          return;
        }
        const label =
          json.meta?.source === "live" ? "Live MEXC" : json.meta?.source === "cached" ? "Cached MEXC" : "Fallback cache";
        if (!paint(candles, label)) {
          window.setTimeout(() => {
            if (!cancelled) paint(candles, label);
          }, 50);
        }
      } catch {
        if (!cancelled && !candlesRef.current.length) setStatus("Chart request failed");
      }
    }

    load();
    const timer = setInterval(load, 12_000);
    return () => {
      cancelled = true;
      clearTimeout(seed);
      clearInterval(timer);
    };
  }, [symbol, timeframe, initialCandles, signal?.currentPrice, signal?.lastPrice]);

  useEffect(() => {
    const series = candleRef.current;
    if (!series) return;
    for (const line of linesRef.current) series.removePriceLine(line);
    linesRef.current = [];
    const specs = [
      signal ? { price: signal.entry, color: "#f0b90b", title: "Entry" } : null,
      signal ? { price: signal.tp1, color: "#0ecb81", title: "TP1" } : null,
      signal ? { price: signal.tp2, color: "#3ddc97", title: "TP2" } : null,
      signal ? { price: signal.tp3, color: "#7dffc3", title: "TP3" } : null,
      signal ? { price: signal.sl, color: "#f6465d", title: "SL" } : null,
      livePrice > 0 ? { price: livePrice, color: "#3d8bfd", title: "Live" } : null,
    ].filter((item): item is { price: number; color: string; title: string } => Boolean(item));
    linesRef.current = specs.map((spec) =>
      series.createPriceLine({
        price: spec.price,
        color: spec.color,
        lineWidth: 1,
        lineStyle: spec.title === "Live" ? LineStyle.Solid : LineStyle.Dashed,
        axisLabelVisible: true,
        title: spec.title,
      }),
    );
  }, [signal, symbol, timeframe, livePrice, status]);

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
        <span className="num chart-status">
          <i className="live-dot" />
          LIVE · {symbol} · {status} · {source}
        </span>
        {onFullChart ? (
          <button className="btn" type="button" onClick={onFullChart}>
            Full Chart
          </button>
        ) : null}
      </div>
      <div className="chart-wrap" ref={hostRef} style={{ height }} />
      {failed ? <div className="chart-fallback">Chart canvas could not start. Price levels remain listed above.</div> : null}
    </div>
  );
}
