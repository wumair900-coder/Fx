"use client";

import { useMemo, useState } from "react";
import CandlestickChart from "./CandlestickChart";
import DataBadge from "./DataBadge";
import ErrorBoundary from "./ErrorBoundary";
import { formatPrice, formatTime } from "@/lib/format";
import type { MarketStructureSnapshot } from "@/lib/marketStructure";
import { STRUCTURE_TIMEFRAMES } from "@/lib/marketStructure";
import type { ChartTimeframe } from "@/lib/types";

function candleTime(time: number) {
  return formatTime(new Date(time * 1000).toISOString());
}

export default function MarketStructurePanel({
  structure,
  timeframe,
  onTimeframe,
  priceScale = 2,
}: {
  structure: MarketStructureSnapshot | null;
  timeframe: ChartTimeframe;
  onTimeframe: (tf: ChartTimeframe) => void;
  priceScale?: number;
}) {
  const [chartOverlay, setChartOverlay] = useState(false);
  const extraLines = useMemo(() => {
    if (!structure) return [];
    return [
      ...structure.support.slice(0, 2).map((price) => ({ price, color: "#38bdf8", title: "S" })),
      ...structure.resistance.slice(0, 2).map((price) => ({ price, color: "#fb7185", title: "R" })),
      ...structure.orderBlocks.slice(-2).map((block) => ({
        price: (block.high + block.low) / 2,
        color: block.direction === "bullish" ? "#0ecb81" : "#f6465d",
        title: block.direction === "bullish" ? "Bull OB" : "Bear OB",
      })),
    ];
  }, [structure]);
  if (!structure) return <div className="loading">Reading closed MEXC candles for BOS, CHoCH, order blocks, and FVGs…</div>;

  return (
    <article className="card intel-card">
      <div className="card-head">
        <h3>Advanced Market Structure</h3>
        <span className={`dir ${structure.bias === "bearish" ? "SHORT" : "LONG"}`}>{structure.bias.toUpperCase()}</span>
      </div>
      <p>
        BOS, CHoCH, order blocks, fair value gaps, support/resistance, and liquidity sweeps are inferred from closed
        MEXC Futures candles. They describe structure; they are not guaranteed trade signals.
      </p>
      <div className="tf structure-tf">
        {STRUCTURE_TIMEFRAMES.map((item) => (
          <button key={item} type="button" className={timeframe === item ? "active" : ""} onClick={() => onTimeframe(item)}>
            {item}
          </button>
        ))}
      </div>
      <label className="overlay-toggle">
        <input type="checkbox" checked={chartOverlay} onChange={(event) => setChartOverlay(event.target.checked)} />
        Show structure on chart
      </label>
      {chartOverlay ? (
        <ErrorBoundary label={`structure chart ${structure.symbol}`} fallback={<div className="chart-fallback">Chart unavailable. Structure levels below are still listed.</div>}>
          <CandlestickChart
            key={`${structure.symbol}-${timeframe}-structure`}
            symbol={structure.symbol}
            timeframe={timeframe}
            onTimeframe={onTimeframe}
            extraLines={extraLines}
            height={240}
          />
        </ErrorBoundary>
      ) : null}
      <div className="dash-grid heatmap-stats">
        <div className="stat"><span>Last close</span><strong className="num">{formatPrice(structure.lastClose, priceScale)}</strong></div>
        <div className="stat"><span>Closed candle</span><strong className="num">{candleTime(structure.lastCandleTime)}</strong></div>
      </div>
      <h3>BOS & CHoCH</h3>
      {structure.breaks.length ? structure.breaks.slice().reverse().map((item, index) => (
        <div key={`${item.kind}-${item.time}-${item.direction}-${item.swingTime}-${index}`} className="intel-row">
          <span>{item.kind} {item.direction} · swing {formatPrice(item.swingPrice, priceScale)}</span>
          <span className="num">{formatPrice(item.price, priceScale)} · {candleTime(item.time)}</span>
        </div>
      )) : <p className="muted">No confirmed BOS or CHoCH on the closed-candle sample.</p>}
      <h3>Order blocks</h3>
      {structure.orderBlocks.length ? structure.orderBlocks.slice().reverse().map((block, index) => (
        <div key={`${block.time}-${block.direction}-${block.bosTime}-${index}`} className="intel-row">
          <span>{block.direction} order block</span>
          <span className="num">{formatPrice(block.low, priceScale)} – {formatPrice(block.high, priceScale)}</span>
        </div>
      )) : <p className="muted">No order block identified after the latest structure breaks.</p>}
      <h3>Fair value gaps</h3>
      {structure.fairValueGaps.length ? structure.fairValueGaps.slice().reverse().map((gap, index) => (
        <div key={`${gap.time}-${gap.direction}-${gap.low}-${gap.high}-${index}`} className="intel-row">
          <span>{gap.direction} FVG · {gap.filled ? "filled" : gap.mitigated ? "mitigated" : "unfilled"}</span>
          <span className="num">{formatPrice(gap.low, priceScale)} – {formatPrice(gap.high, priceScale)}</span>
        </div>
      )) : <p className="muted">No 3-candle fair value gap on this sample.</p>}
      <h3>Support & resistance</h3>
      <div className="zone-row">
        {structure.support.map((price, index) => (
          <span key={`s-${price}-${index}`} className="activity-badge">S {formatPrice(price, priceScale)}</span>
        ))}
        {structure.resistance.map((price, index) => (
          <span key={`r-${price}-${index}`} className="activity-badge">R {formatPrice(price, priceScale)}</span>
        ))}
      </div>
      <h3>Liquidity sweeps</h3>
      {structure.liquiditySweeps.length ? structure.liquiditySweeps.slice().reverse().map((sweep, index) => (
        <div key={`${sweep.time}-${sweep.side}-${sweep.swingPrice}-${index}`} className="intel-row">
          <span>{sweep.side === "buy_side" ? "Buy-side sweep" : "Sell-side sweep"} of {formatPrice(sweep.swingPrice, priceScale)}</span>
          <span className="num">{candleTime(sweep.time)}</span>
        </div>
      )) : <p className="muted">No wick sweep beyond a prior swing that closed back inside the range.</p>}
      <DataBadge stamp={structure.stamp} />
    </article>
  );
}
