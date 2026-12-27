"use client";

import DataBadge from "./DataBadge";
import { formatCompact, formatTime } from "@/lib/format";
import type { VolumeDeltaSnapshot } from "@/lib/volumeDelta";

function CvdSparkline({ series }: { series: VolumeDeltaSnapshot["cvdSeries"] }) {
  if (series.length < 2) return <p className="muted">Need more MEXC deals to draw CVD.</p>;
  const values = series.map((point) => point.cvd);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 320;
  const height = 72;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - min) / span) * (height - 8) - 4;
      return `${x},${y}`;
    })
    .join(" ");
  const last = values[values.length - 1];
  return (
    <svg className="cvd-spark" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Cumulative volume delta">
      <polyline fill="none" stroke={last >= 0 ? "#0ecb81" : "#f6465d"} strokeWidth="2" points={points} />
    </svg>
  );
}

export default function VolumeDeltaPanel({ delta }: { delta: VolumeDeltaSnapshot | null }) {
  if (!delta) return <div className="loading">Loading aggressive buy/sell volume from live MEXC deals…</div>;
  const covered = delta.candleTaker.filter((row) => row.coveredByDeals).slice(-8);
  return (
    <article className="card intel-card">
      <div className="card-head">
        <h3>Volume Delta & CVD</h3>
        <span className={`activity-badge ${delta.pressure === "Aggressive Buying" ? "hot" : ""}`}>{delta.pressure}</span>
      </div>
      <p>
        Aggressive buy and sell volume come from the latest MEXC Futures deals. Candle taker volume is inferred by
        bucketing those deals into 15m windows because MEXC klines do not publish a taker-buy field.
      </p>
      <div className="dash-grid heatmap-stats">
        <div className="stat"><span>Aggressive buy</span><strong className="num up">{formatCompact(delta.aggressiveBuyVolume)}</strong></div>
        <div className="stat"><span>Aggressive sell</span><strong className="num down">{formatCompact(delta.aggressiveSellVolume)}</strong></div>
        <div className="stat"><span>Net volume delta</span><strong className={`num ${delta.netVolumeDelta >= 0 ? "up" : "down"}`}>{formatCompact(delta.netVolumeDelta)}</strong></div>
        <div className="stat"><span>Imbalance</span><strong className={`num ${delta.volumeImbalancePct >= 0 ? "up" : "down"}`}>{delta.volumeImbalancePct.toFixed(2)}%</strong></div>
        <div className="stat"><span>CVD</span><strong className={`num ${delta.cvd >= 0 ? "up" : "down"}`}>{formatCompact(delta.cvd)}</strong></div>
        <div className="stat"><span>Deal sample</span><strong className="num">{delta.dealCount}</strong></div>
      </div>
      <CvdSparkline series={delta.cvdSeries} />
      <div className="cvd-bars" aria-label="Recent deal delta bars">
        {(() => {
          const recent = delta.cvdSeries.slice(-24);
          const peak = Math.max(...recent.map((point) => Math.abs(point.delta)), 1);
          return recent.map((point, index) => (
            <span
              key={`${point.time}-${point.cvd}-${index}`}
              className={point.delta >= 0 ? "cvd-bar up-bar" : "cvd-bar down-bar"}
              style={{ height: `${Math.min(100, Math.max(8, (Math.abs(point.delta) / peak) * 100))}%` }}
              title={`${point.delta >= 0 ? "Buy" : "Sell"} ${Math.abs(point.delta)}`}
            />
          ));
        })()}
      </div>
      <h3>15m candle taker volume</h3>
      {covered.length ? covered.map((row, index) => (
        <div key={`${row.time}-${index}`} className="intel-row">
          <span>{formatTime(new Date(row.time * 1000).toISOString())}</span>
          <span className="num">
            Buy {formatCompact(row.takerBuyVolume)} · Sell {formatCompact(row.takerSellVolume)} · Δ {formatCompact(row.delta)}
          </span>
        </div>
      )) : <p className="muted">The current deal sample does not yet overlap a closed 15m window.</p>}
      <p className="muted">Live timestamp {formatTime(delta.lastUpdated)}</p>
      <div className="badge-stack">
        <DataBadge stamp={delta.stamp} />
        <DataBadge stamp={delta.candleStamp} />
      </div>
    </article>
  );
}
