"use client";

import DataBadge from "./DataBadge";
import { formatCompact, formatPrice, formatTime } from "@/lib/format";
import type { LiquidationHeatmap } from "@/lib/liquidationHeatmap";

export default function LiquidationHeatmapPanel({
  heatmap,
  priceScale = 2,
}: {
  heatmap: LiquidationHeatmap | null;
  priceScale?: number;
}) {
  if (!heatmap) return <div className="loading">Loading estimated liquidation heatmap from live MEXC price, OI, and swings…</div>;
  const maxIntensity = Math.max(...heatmap.bins.map((bin) => bin.intensity), 1);
  return (
    <article className="card intel-card heatmap-card">
      <div className="card-head">
        <h3>Liquidation Heatmap</h3>
        <span className="activity-badge">Estimated</span>
      </div>
      <p>
        {heatmap.modelLabel}. Long-liquidation clusters sit below price; short-liquidation clusters sit above price.
        This is not an exchange-private liquidation book and is not a trade guarantee.
      </p>
      <div className="dash-grid heatmap-stats">
        <div className="stat"><span>Last</span><strong className="num">{formatPrice(heatmap.lastPrice, priceScale)}</strong></div>
        <div className="stat"><span>Mark</span><strong className="num">{formatPrice(heatmap.markPrice, priceScale)}</strong></div>
        <div className="stat"><span>Open interest</span><strong className="num">{formatCompact(heatmap.holdVol)}</strong></div>
        <div className="stat"><span>Est. OI notional</span><strong className="num">{formatCompact(heatmap.estimatedNotionalOi)}</strong></div>
      </div>
      <div className="heatmap-legend">
        <span className="up">Short liquidations above</span>
        <span className="down">Long liquidations below</span>
        <span className="muted">Updated {formatTime(heatmap.lastUpdated)}</span>
      </div>
      <div className="heatmap-track" role="img" aria-label="Estimated liquidation intensity by price">
        {heatmap.bins.map((bin, index) => {
          const above = bin.mid >= heatmap.markPrice;
          const width = Math.max(6, (bin.intensity / maxIntensity) * 100);
          return (
            <div key={`${bin.priceLow}-${bin.priceHigh}-${index}`} className={`heatmap-row ${above ? "short-liq" : "long-liq"} ${bin.cluster ? "cluster" : ""} ${bin.sweepArea ? "sweep" : ""}`}>
              <span className="num heatmap-price">{formatPrice(bin.mid, priceScale)}</span>
              <span className="heatmap-bar-wrap">
                <span className="heatmap-bar" style={{ width: `${width}%` }} />
              </span>
              <span className="heatmap-flags">
                {bin.cluster ? "Cluster" : ""}
                {bin.sweepArea ? " Sweep" : ""}
              </span>
            </div>
          );
        })}
      </div>
      <div className="zone-row">
        {heatmap.zones.map((zone, index) => (
          <span key={`${zone.side}-${zone.leverage}-${index}`} className="activity-badge">
            {zone.leverage}x {zone.side === "long" ? "L" : "S"} {formatPrice(zone.price, priceScale)}
          </span>
        ))}
      </div>
      <h3>Liquidity clusters</h3>
      {heatmap.clusters.length ? heatmap.clusters.map((cluster, index) => (
        <div key={`${cluster.side}-${cluster.price}-${index}`} className="intel-row">
          <span>{cluster.label}</span>
          <span className="num">{formatPrice(cluster.price, priceScale)}</span>
        </div>
      )) : <p className="muted">No high-intensity cluster in the current estimated map.</p>}
      <h3>Potential liquidity sweep areas</h3>
      {heatmap.sweepAreas.map((area) => (
        <div key={area.side} className="intel-row">
          <span>{area.label}</span>
          <span className="num">{formatPrice(area.price, priceScale)}</span>
        </div>
      ))}
      <div className="badge-stack">
        <DataBadge stamp={heatmap.stamp} />
        <DataBadge stamp={heatmap.priceStamp} />
        <DataBadge stamp={heatmap.oiStamp} />
      </div>
    </article>
  );
}
