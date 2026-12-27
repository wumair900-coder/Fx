"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type UTCTimestamp,
} from "lightweight-charts";
import { lastIndicatorSnapshot } from "@/lib/engine";
import { formatTime, priceDigits, tradeCloseLabel } from "@/lib/format";
import { formatKsaChartTick, formatKsaChartTime, type KsaChartTime } from "@/lib/ksaTime";
import type { Candle, ChartTimeframe, Signal } from "@/lib/types";
import { CHART_TIMEFRAMES } from "@/lib/types";

const EMPTY_CANDLES: Candle[] = [];
const EMPTY_LINES: Array<{ price: number; color: string; title: string }> = [];
const VISIBLE_CANDLES = 80;

type OverlayKey = "ema" | "vwap" | "bb" | "supertrend" | "sr" | "fib";

type Props = {
  symbol: string;
  timeframe: ChartTimeframe;
  onTimeframe: (tf: ChartTimeframe) => void;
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
  extraLines?: Array<{ price: number; color: string; title: string }>;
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

function linePoints(candles: Candle[], values: number[]) {
  return candles
    .map((candle, i) =>
      Number.isFinite(values[i]) ? { time: candle.time as UTCTimestamp, value: values[i] } : null,
    )
    .filter((point): point is { time: UTCTimestamp; value: number } => Boolean(point));
}

function defaultOverlays(): Record<OverlayKey, boolean> {
  return {
    ema: false,
    vwap: false,
    bb: false,
    supertrend: false,
    sr: false,
    fib: false,
  };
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
  extraLines = EMPTY_LINES,
}: Props) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const volumeRef = useRef<ISeriesApi<"Histogram"> | null>(null);
  const overlayRef = useRef<Record<string, ISeriesApi<"Line">>>({});
  const linesRef = useRef<IPriceLine[]>([]);
  const seededCandles = sanitizeCandles(initialCandles);
  const candlesRef = useRef<Candle[]>(seededCandles);
  const signalRef = useRef(signal);
  const fittedKeyRef = useRef<string | null>(null);
  const [chartCandles, setChartCandles] = useState<Candle[]>(seededCandles);
  const [status, setStatus] = useState(seededCandles.length ? `${seededCandles.length} candles` : "Loading chart…");
  const [source, setSource] = useState(seededCandles.length ? "Live MEXC" : "—");
  const [livePrice, setLivePrice] = useState(signal?.currentPrice ?? signal?.lastPrice ?? seededCandles.at(-1)?.close ?? 0);
  const [failed, setFailed] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!seededCandles.length);
  const [retryNonce, setRetryNonce] = useState(0);
  const [chartEpoch, setChartEpoch] = useState(0);
  const [overlaysOpen, setOverlaysOpen] = useState(false);
  const [overlays, setOverlays] = useState<Record<OverlayKey, boolean>>(defaultOverlays);
  const snapshot = useMemo(() => lastIndicatorSnapshot(chartCandles), [chartCandles]);
  const rangeKey = `${symbol}|${timeframe}`;

  useEffect(() => {
    const media = window.matchMedia("(max-width: 767px)");
    const apply = () => {
      if (media.matches) {
        setOverlays((prev) => ({ ...prev, ema: false, sr: false }));
        setOverlaysOpen(false);
      } else {
        setOverlays((prev) => ({ ...prev, ema: true, sr: true }));
        setOverlaysOpen(true);
      }
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);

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
        localization: {
          locale: "en-GB",
          timeFormatter: (time: KsaChartTime) => formatKsaChartTime(time),
        },
        timeScale: {
          borderColor: "#2a313c",
          timeVisible: true,
          secondsVisible: false,
          tickMarkFormatter: (time: KsaChartTime, tickMarkType: number) => formatKsaChartTick(time, tickMarkType),
        },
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
      const overlayColors: Record<string, string> = {
        ema9: "#f0b90b",
        ema21: "#3d8bfd",
        ema50: "#c084fc",
        ema200: "#f97316",
        vwap: "#22d3ee",
        bbUpper: "#94a3b8",
        bbMiddle: "#64748b",
        bbLower: "#94a3b8",
        supertrend: "#0ecb81",
      };
      overlayRef.current = {};
      for (const [key, color] of Object.entries(overlayColors)) {
        overlayRef.current[key] = chart.addSeries(LineSeries, {
          color,
          lineWidth: 1,
          priceLineVisible: false,
          lastValueVisible: false,
        });
      }
      chartRef.current = chart;
      candleRef.current = candles;
      volumeRef.current = volume;
      fittedKeyRef.current = null;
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
        overlayRef.current = {};
      };
    } catch (error) {
      chartRef.current = null;
      candleRef.current = null;
      volumeRef.current = null;
      const message = error instanceof Error ? error.message : "Chart canvas could not start";
      window.setTimeout(() => {
        setFailed(true);
        setLoading(false);
        setLoadError(message);
        setStatus("Chart failed to start");
      }, 0);
    }
  }, [height, interactive, symbol, chartEpoch]);

  useEffect(() => {
    let cancelled = false;
    if (!candlesRef.current.length) candlesRef.current = sanitizeCandles(initialCandles);

    function applyInitialRange(count: number) {
      const chart = chartRef.current;
      if (!chart || fittedKeyRef.current === rangeKey || count <= 0) return;
      const visible = Math.min(count, VISIBLE_CANDLES);
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, count - visible),
        to: count + 2,
      });
      fittedKeyRef.current = rangeKey;
    }

    function paint(raw: Candle[], nextSource: string) {
      const candles = sanitizeCandles(raw);
      if (!candleRef.current || !volumeRef.current || !candles.length) return false;
      candlesRef.current = candles;
      setChartCandles(candles);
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
      const snap = lastIndicatorSnapshot(candles);
      const series = overlayRef.current;
      const setLine = (key: string, values: number[], visible: boolean) => {
        series[key]?.applyOptions({ visible });
        series[key]?.setData(visible ? linePoints(candles, values) : []);
      };
      setLine("ema9", snap.series.ema9, overlays.ema);
      setLine("ema21", snap.series.ema21, overlays.ema);
      setLine("ema50", snap.series.ema50, overlays.ema);
      setLine("ema200", snap.series.ema200, overlays.ema);
      setLine("vwap", snap.series.vwap, overlays.vwap);
      setLine("bbUpper", snap.series.bbUpper, overlays.bb);
      setLine("bbMiddle", snap.series.bbMiddle, overlays.bb);
      setLine("bbLower", snap.series.bbLower, overlays.bb);
      setLine("supertrend", snap.series.supertrend, overlays.supertrend);
      applyInitialRange(candles.length);
      const last = candles[candles.length - 1];
      setLivePrice(signalRef.current?.currentPrice ?? signalRef.current?.lastPrice ?? last.close);
      setSource(nextSource);
      setStatus(`${candles.length} candles`);
      setFailed(false);
      setLoadError(null);
      setLoading(false);
      return true;
    }

    const seed = window.setTimeout(() => {
      if (!cancelled && initialCandles.length) paint(initialCandles, "Live MEXC");
      if (!cancelled && !chartRef.current) {
        setFailed(true);
        setLoading(false);
        setLoadError("Chart canvas could not start");
        setStatus("Chart failed to start");
      }
    }, 0);

    async function load() {
      if (!cancelled && !candlesRef.current.length) {
        setLoading(true);
        setStatus("Loading chart…");
      }
      try {
        const res = await fetch(`/api/klines?symbol=${encodeURIComponent(symbol)}&tf=${timeframe}`, {
          cache: "no-store",
        });
        const text = await res.text();
        let json: { error?: string; candles?: Candle[]; meta?: { source?: string } } = {};
        try {
          json = JSON.parse(text) as typeof json;
        } catch {
          if (!cancelled) {
            setLoading(false);
            if (!candlesRef.current.length) {
              setLoadError("Chart data unavailable");
              setStatus("Chart data unavailable");
            }
          }
          return;
        }
        if (cancelled) return;
        const candles = sanitizeCandles(json.candles);
        if (!res.ok || !candles.length) {
          setLoading(false);
          if (!candlesRef.current.length) {
            setLoadError(json.error || "Chart data unavailable");
            setStatus(json.error || "Chart data unavailable");
          }
          return;
        }
        const label =
          json.meta?.source === "live" ? "Live MEXC" : json.meta?.source === "cached" ? "Cached MEXC" : "Fallback cache";
        if (!paint(candles, label)) {
          window.setTimeout(() => {
            if (!cancelled && !paint(candles, label) && !candlesRef.current.length) {
              setLoading(false);
              setLoadError("Chart series was not ready");
              setStatus("Chart series was not ready");
            }
          }, 50);
        }
      } catch (error) {
        if (!cancelled) {
          setLoading(false);
          if (!candlesRef.current.length) {
            setLoadError(error instanceof Error ? error.message : "Chart request failed");
            setStatus("Chart request failed");
          }
        }
      }
    }

    load();
    const timer = setInterval(load, 10_000);
    return () => {
      cancelled = true;
      clearTimeout(seed);
      clearInterval(timer);
    };
    // initialCandles is only a seed; live polls must not reset zoom/pan.
  }, [symbol, timeframe, overlays, retryNonce, rangeKey]);

  useEffect(() => {
    const series = candleRef.current;
    if (!series) return;
    for (const line of linesRef.current) series.removePriceLine(line);
    linesRef.current = [];
    const fib = snapshot.fib;
    const specs = [
      signal ? { price: signal.entry, color: "#f0b90b", title: "Entry" } : null,
      signal ? { price: signal.tp1, color: "#0ecb81", title: "TP1" } : null,
      signal ? { price: signal.tp2, color: "#3ddc97", title: "TP2" } : null,
      signal ? { price: signal.tp3, color: "#7dffc3", title: "TP3" } : null,
      signal ? { price: signal.sl, color: "#f6465d", title: "SL" } : null,
      signal?.liquidationPrice ? { price: signal.liquidationPrice, color: "#ff7ad9", title: "LIQ" } : null,
      overlays.sr && Number.isFinite(snapshot.supportResistance.support)
        ? { price: snapshot.supportResistance.support, color: "#38bdf8", title: "S" }
        : null,
      overlays.sr && Number.isFinite(snapshot.supportResistance.resistance)
        ? { price: snapshot.supportResistance.resistance, color: "#fb7185", title: "R" }
        : null,
      overlays.fib && Number.isFinite(fib.fib382) ? { price: fib.fib382, color: "#a78bfa", title: "Fib 38.2" } : null,
      overlays.fib && Number.isFinite(fib.fib500) ? { price: fib.fib500, color: "#c4b5fd", title: "Fib 50" } : null,
      overlays.fib && Number.isFinite(fib.fib618) ? { price: fib.fib618, color: "#ddd6fe", title: "Fib 61.8" } : null,
      (signal?.currentPrice ?? signal?.lastPrice ?? livePrice) > 0
        ? { price: signal?.currentPrice ?? signal?.lastPrice ?? livePrice, color: "#3d8bfd", title: "Live" }
        : null,
      ...extraLines,
    ].filter((item): item is { price: number; color: string; title: string } => Boolean(item && Number.isFinite(item.price)));
    linesRef.current = specs.map((spec) =>
      series.createPriceLine({
        price: spec.price,
        color: spec.color,
        lineWidth: spec.title === "Entry" || spec.title === "SL" || spec.title.startsWith("TP") ? 2 : 1,
        lineStyle: spec.title === "Live" ? LineStyle.Solid : LineStyle.Dashed,
        axisLabelVisible: true,
        title: spec.title,
      }),
    );
  }, [signal, symbol, timeframe, livePrice, status, overlays, snapshot, extraLines]);

  useEffect(() => {
    signalRef.current = signal;
  }, [signal]);

  useEffect(() => {
    fittedKeyRef.current = null;
    candlesRef.current = [];
  }, [symbol, timeframe, retryNonce]);

  function retryChart() {
    setFailed(false);
    setLoadError(null);
    setLoading(true);
    setStatus("Loading chart…");
    setChartEpoch((value) => value + 1);
    setRetryNonce((value) => value + 1);
  }

  return (
    <div className={interactive ? "chart-interactive" : "chart-passive"}>
      <div className="chart-toolbar">
        <div className="tf">
          {CHART_TIMEFRAMES.map((tf) => (
            <button key={tf} className={tf === timeframe ? "active" : ""} onClick={() => onTimeframe(tf)} type="button">
              {tf}
            </button>
          ))}
        </div>
        <span className="num chart-status">
          <i className="live-dot" />
          LIVE · {symbol} · {status} · {source}
        </span>
        <span className="chart-tz">KSA (UTC+3)</span>
        <button className="btn" type="button" onClick={() => setOverlaysOpen((open) => !open)}>
          Overlays / Indicators
        </button>
        {onFullChart ? (
          <button className="btn" type="button" onClick={onFullChart}>
            Full Chart
          </button>
        ) : null}
      </div>
      {overlaysOpen ? (
        <div className="overlay-toggles">
          {(
            [
              ["ema", "EMA 9/21/50/200"],
              ["vwap", "VWAP"],
              ["bb", "Bollinger"],
              ["supertrend", "Supertrend"],
              ["sr", "S/R"],
              ["fib", "Fibonacci"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              className={`pill ${overlays[key] ? "live" : ""}`}
              type="button"
              onClick={() => setOverlays((prev) => ({ ...prev, [key]: !prev[key] }))}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}
      {signal ? (
        <div className="chart-trade-times">
          <span>Opened: {formatTime(signal.createdAt || signal.timestamp || "")}</span>
          <span>{tradeCloseLabel(signal)}</span>
        </div>
      ) : null}
      <div className="chart-stage">
        {loading ? <div className="chart-state">Loading {symbol} candles…</div> : null}
        <div className="chart-wrap" ref={hostRef} style={{ height }} />
      </div>
      {failed || loadError ? (
        <div className="chart-fallback chart-error">
          <span>{loadError || "Chart canvas could not start. Price levels remain listed above."}</span>
          <button className="btn" type="button" onClick={retryChart}>
            Retry
          </button>
        </div>
      ) : null}
    </div>
  );
}
