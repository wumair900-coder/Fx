"use client";

import { useState } from "react";
import CandlestickChart from "./CandlestickChart";
import ErrorBoundary from "./ErrorBoundary";
import { tradingConfig } from "@/config/trading";
import { copySignalText, formatChangePct, formatCompact, formatPct, formatPrice, formatTime } from "@/lib/format";
import { statusLabel } from "@/lib/hits";
import { estimateLiquidationPrice, leveragedPnlPct, slBeyondLiquidation, tradeOutcome } from "@/lib/risk";
import type { Signal, Timeframe } from "@/lib/types";

function progressPct(signal: Signal, price: number) {
  const long = signal.direction === "LONG";
  const start = signal.sl;
  const end = signal.tp3;
  const span = Math.abs(end - start) || 1;
  const raw = long ? ((price - start) / span) * 100 : ((start - price) / span) * 100;
  return Math.max(0, Math.min(100, raw));
}

function levelPct(signal: Signal, level: number) {
  return progressPct(signal, level);
}

export default function SignalCard({
  signal,
  defaultOpen = true,
  onFullChart,
}: {
  signal: Signal;
  defaultOpen?: boolean;
  onFullChart?: () => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [tf, setTf] = useState<Timeframe>(signal.timeframe);
  const [copied, setCopied] = useState(false);
  const price = signal.currentPrice ?? signal.lastPrice;
  const leverage = signal.leverage ?? tradingConfig.defaultLeverage;
  const feePct = signal.feePct ?? tradingConfig.defaultFeePct;
  const pnl =
    signal.pnlPercent ??
    leveragedPnlPct(signal.direction, signal.entry, signal.exitPrice ?? price, leverage, feePct);
  const liquidation = signal.liquidationPrice ?? estimateLiquidationPrice(signal.direction, signal.entry, leverage);
  const liquidationWarning = signal.slBeyondLiquidation ?? slBeyondLiquidation(signal.direction, signal.sl, liquidation);
  const status = statusLabel(signal.status);
  const outcome = signal.outcome ?? tradeOutcome(signal.status);
  const marker = progressPct(signal, price);
  const openedAt = signal.createdAt || signal.timestamp;

  async function copy() {
    await navigator.clipboard.writeText(copySignalText(signal));
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  return (
    <article className={`card ${signal.direction === "LONG" ? "long" : "short"}`}>
      <div className="card-head">
        <div>
          <div className="pair">{signal.symbol.replace("_", "")}</div>
          <div className="num" style={{ color: "var(--muted)", fontSize: 12, marginTop: 3 }}>
            Live {formatPrice(price, signal.priceScale)} · {formatChangePct(signal.change24h)} · {signal.timeframe}
          </div>
          <div className="activity-row">
            <span className="num">24h Vol ${formatCompact(signal.amount24 ?? 0)}</span>
            <span className={`num ${signal.change24h >= 0 ? "up" : "down"}`}>Move {formatChangePct(signal.change24h)}</span>
            {signal.highVolume ? <span className="activity-badge">High Volume</span> : null}
            {signal.fastMover ? <span className="activity-badge hot">Fast Mover</span> : null}
            {signal.volumeSurge ? <span className="activity-badge">Volume Surge</span> : null}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div className="badge-row">
            {signal.grade ? <span className={`grade grade-${signal.grade.replace("+", "plus")}`}>{signal.grade}</span> : null}
            <span className={`dir ${signal.direction}`}>{signal.direction}</span>
          </div>
          <div className="num" style={{ marginTop: 6, fontSize: 12 }}>
            {signal.confidence}% confluence
          </div>
          <div className={`pnl-badge ${pnl >= 0 ? "up" : "down"}`}>
            {pnl >= 0 ? "+" : ""}
            {pnl.toFixed(2)}% {status === "ACTIVE" ? "unrealized 20x" : "net 20x"}
          </div>
        </div>
      </div>
      <div className="status-row">
        <span className={`status-badge status-${(signal.status || "ACTIVE").toLowerCase()}`}>{status}</span>
        {outcome ? <span className={`status-badge ${outcome === "WIN" ? "status-tp3_hit" : "status-sl_hit"}`}>{outcome}</span> : null}
        <span className="hit-time">Open {formatTime(openedAt)}</span>
        {signal.closedAt ? <span className="hit-time">Close {formatTime(signal.closedAt)}</span> : null}
        {signal.tp1HitAt ? <span className="hit-time">TP1 {formatTime(signal.tp1HitAt)}</span> : null}
        {signal.tp2HitAt ? <span className="hit-time">TP2 {formatTime(signal.tp2HitAt)}</span> : null}
        {signal.tp3HitAt ? <span className="hit-time">TP3 {formatTime(signal.tp3HitAt)}</span> : null}
        {signal.slHitAt ? <span className="hit-time">SL {formatTime(signal.slHitAt)}</span> : null}
      </div>
      <div className="progress-wrap">
        <div className="progress-track">
          <i className="progress-fill" style={{ width: `${marker}%` }} />
          <b className="progress-marker" style={{ left: `${marker}%` }} />
          {[
            ["SL", signal.sl],
            ["Entry", signal.entry],
            ["TP1", signal.tp1],
            ["TP2", signal.tp2],
            ["TP3", signal.tp3],
          ].map(([label, level]) => (
            <span key={label} className="progress-level" style={{ left: `${levelPct(signal, Number(level))}%` }}>
              {label}
            </span>
          ))}
        </div>
      </div>
      <div className="levels">
        <div className="level">
          <span>Entry</span>
          <strong className="num">{formatPrice(signal.entry, signal.priceScale)}</strong>
        </div>
        <div className="level">
          <span>Zone</span>
          <strong className="num">
            {formatPrice(signal.entryLow, signal.priceScale)} – {formatPrice(signal.entryHigh, signal.priceScale)}
          </strong>
        </div>
        <div className="level">
          <span>Stop loss {signal.slHitAt ? "✓" : ""}</span>
          <strong className="num down">
            {formatPrice(signal.sl, signal.priceScale)} ({formatPct(-Math.abs(signal.slPct) / 100)})
          </strong>
        </div>
        <div className="level">
          <span>TP1 {signal.tp1HitAt ? "✓" : ""}</span>
          <strong className="num up">
            {formatPrice(signal.tp1, signal.priceScale)} ({formatPct(signal.tp1Pct / 100)})
          </strong>
        </div>
        <div className="level">
          <span>TP2 {signal.tp2HitAt ? "✓" : ""}</span>
          <strong className="num up">
            {formatPrice(signal.tp2, signal.priceScale)} ({formatPct(signal.tp2Pct / 100)})
          </strong>
        </div>
        <div className="level">
          <span>TP3 / R:R {signal.tp3HitAt ? "✓" : ""}</span>
          <strong className="num up">
            {formatPrice(signal.tp3, signal.priceScale)} · {signal.rr.toFixed(2)}
          </strong>
        </div>
        <div className="level">
          <span>Live price</span>
          <strong className="num">{formatPrice(price, signal.priceScale)}</strong>
        </div>
        <div className="level">
          <span>Est. liquidation {leverage}x</span>
          <strong className="num">{formatPrice(liquidation, signal.priceScale)}</strong>
        </div>
      </div>
      {liquidationWarning ? (
        <div className="error-banner" style={{ marginTop: 10 }}>
          Warning: SL is farther from entry than the estimated {leverage}x liquidation price. The position can be liquidated before the stop.
        </div>
      ) : null}
      <div className="confluence-box">
        <strong>Setup Confluence / Why This Signal</strong>
        <ul className="reasons">
          {(signal.reasons || []).map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>
      </div>
      {open ? (
        <ErrorBoundary label={`chart ${signal.symbol}`} fallback={<div className="chart-fallback">Chart unavailable for {signal.symbol}. The signal levels above are still valid.</div>}>
          <CandlestickChart
            symbol={signal.symbol}
            timeframe={tf}
            onTimeframe={setTf}
            signal={signal}
            initialCandles={tf === signal.timeframe ? signal.candles : undefined}
            onFullChart={onFullChart}
          />
        </ErrorBoundary>
      ) : null}
      <div className="card-actions">
        <span className="num" style={{ color: "var(--muted)", fontSize: 11 }}>
          Lev {leverage}x · fee {feePct}% · {formatTime(openedAt)}
        </span>
        <div className="controls">
          <button className="btn" type="button" onClick={() => setOpen((v) => !v)}>
            {open ? "Hide chart" : "Chart"}
          </button>
          <button className="btn primary" type="button" onClick={copy}>
            {copied ? "Copied" : "Copy Signal"}
          </button>
        </div>
      </div>
    </article>
  );
}
