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
import { formatTime, priceDigits, tradeCloseLabel } from "@/lib/format";
import type { Candle, Signal, Timeframe } from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

const EMPTY_CANDLES: Candle[] = [];

type Props = {
  symbol: string;
  timeframe: Timeframe;
  onTimeframe: (tf: Timeframe) => void;
  signal?: Pick<
    Signal,
    | "entry"
    | "tp1"
    | "tp2"
    | "tp3"
    | "sl"
    | "direction"
    | "currentPrice"
    | "lastPrice"
    | "priceScale"
    | "liquidationPrice"
    | "status"
    | "createdAt"
    | "timestamp"
    | "closedAt"
    | "slHitAt"
    | "tp3HitAt"
  > | null;
  initialCandles?: Candle[];
  height?: number;
  interactive?: boolean;
  onFullChart?: () => void;
};

export function sanitizeCandles(input: Candle[] | undefined): Candle[] {
  const byTime = new Map<number, Candle>();
  for (const candle of input || []) {
    const time = Math.floor(Number(candle.time));
    const open = Number(candle.open);
    const high = Number(candle.high);
    const low = Number(candle.low);
    const close = Number(candle.close);
    const volume = Number(candle.volume);
    if (![time, open, high, low, close].every(Number.isFinite) || time <= 0) continue;
    if (high < low || open <= 0 || close <= 0) continue;
    byTime.set(time, {
      time,
      open,
      high: Math.max(high, open, close),
      low: Math.min(low, open, close),
      close,
      volume: Number.isFinite(volume) ? volume : 0,
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function chartPrecision(signal: Props["signal"], candles: Candle[]) {
  const sample = signal?.lastPrice || signal?.entry || candles.at(-1)?.close || 1;
  return priceDigits(sample, signal?.priceScale);
}

export default function CandlestickChart({
  symbol,
  timeframe,
  onTimeframe,
  signal,
  initialCandles = EMPTY_CANDLES,
  height = 220,
  interactive = false,
  onFullChart,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const linesRef = useRef<IPriceLine[]>([]);
  const seededCandles = sanitizeCandles(initialCandles);
  const candlesRef = useRef<Candle[]>(seededCandles);
  const signalRef = useRef(signal);
  const [status, setStatus] = useState(seededCandles.length ? `${seededCandles.length} candles` : "Loading chart…");
  const [source, setSource] = useState(seededCandles.length ? "Live MEXC" : "—");
  const [livePrice, setLivePrice] = useState(signal?.currentPrice ?? signal?.lastPrice ?? seededCandles.at(-1)?.close ?? 0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let chart: IChartApi | null = null;
    const resize = () => {
      if (!chart || !host) return;
      chart.applyOptions({
        width: Math.max(host.clientWidth, 1),
        height: Math.max(host.clientHeight, height),
      });
    };
    try {
      const precision = chartPrecision(signalRef.current, candlesRef.current);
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
        crosshair: { mode: interactive ? CrosshairMode.Normal : CrosshairMode.Magnet },
        rightPriceScale: { borderColor: "#2a313c" },
        timeScale: { borderColor: "#2a313c", timeVisible: true, secondsVisible: false },
        handleScroll: interactive
          ? true
          : { mouseWheel: false, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false },
        handleScale: interactive
          ? true
          : { axisPressedMouseMove: false, mouseWheel: false, pinch: false },
      });
      const candles = chart.addSeries(CandlestickSeries, {
        upColor: "#0ecb81",
        downColor: "#f6465d",
        borderVisible: false,
        wickUpColor: "#0ecb81",
        wickDownColor: "#f6465d",
        priceFormat: {
          type: "price",
          precision,
          minMove: Number((10 ** -precision).toFixed(precision)),
        },
        autoscaleInfoProvider: (original: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
          const base = original();
          const levels = [
            signalRef.current?.entry,
            signalRef.current?.tp1,
            signalRef.current?.tp2,
            signalRef.current?.tp3,
            signalRef.current?.sl,
            signalRef.current?.liquidationPrice,
          ].filter((value): value is number => Number.isFinite(value));
          if (!base || !levels.length) return base;
          return {
            priceRange: {
              minValue: Math.min(base.priceRange.minValue, ...levels),
              maxValue: Math.max(base.priceRange.maxValue, ...levels),
            },
          };
        },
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
  }, [height, interactive, symbol]);

  useEffect(() => {
    let cancelled = false;

    function paint(raw: Candle[], nextSource: string) {
      const candles = sanitizeCandles(raw);
      if (!candleRef.current || !volumeRef.current || !candles.length) return false;
      candlesRef.current = candles;
      candleRef.current.setData(
        candles.map((candle) => ({
          time: candle.time as UTCTimestamp,
          open: candle.open,
          high: candle.high,
          low: candle.low,
          close: candle.close,
        })),
      );
      volumeRef.current.setData(
        candles.map((candle) => ({
          time: candle.time as UTCTimestamp,
          value: candle.volume,
          color: candle.close >= candle.open ? "rgba(14,203,129,0.35)" : "rgba(246,70,93,0.35)",
        })),
      );
      chartRef.current?.timeScale().fitContent();
      const last = candles[candles.length - 1];
      setLivePrice(signalRef.current?.currentPrice ?? signalRef.current?.lastPrice ?? last.close);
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
        const candles = sanitizeCandles(json.candles);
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
    const timer = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      clearTimeout(seed);
      clearInterval(timer);
    };
  }, [symbol, timeframe]);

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
      signal?.liquidationPrice ? { price: signal.liquidationPrice, color: "#ff7ad9", title: "LIQ" } : null,
      (signal?.currentPrice ?? signal?.lastPrice ?? livePrice) > 0
        ? { price: signal?.currentPrice ?? signal?.lastPrice ?? livePrice, color: "#3d8bfd", title: "Live" }
        : null,
    ].filter((item): item is { price: number; color: string; title: string } => Boolean(item && Number.isFinite(item.price)));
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


  useEffect(() => {
    signalRef.current = signal;
  }, [signal]);

  return (
    <div className={interactive ? "chart-interactive" : "chart-passive"}>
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
      {signal ? (
        <div className="chart-trade-times">
          <span>Opened: {formatTime(signal.createdAt || signal.timestamp || "")}</span>
          <span>{tradeCloseLabel(signal)}</span>
        </div>
      ) : null}
      <div className="chart-stage">
        <div className="chart-wrap" ref={hostRef} style={{ height }} />
      </div>
      {failed ? <div className="chart-fallback">Chart canvas could not start. Price levels remain listed above.</div> : null}
    </div>
  );
}
