"use client";

import { useState } from "react";
import CandlestickChart from "./CandlestickChart";
import ErrorBoundary from "./ErrorBoundary";
import { copySignalText, formatChangePct, formatCompact, formatPct, formatPrice, formatTime, tradeCloseLabel } from "@/lib/format";
import { copyText, getShareUrl } from "@/lib/share";
import { statusLabel } from "@/lib/hits";
import { formatLeveragedPnl } from "@/lib/leverage";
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
  const [shared, setShared] = useState(false);
  const price = signal.currentPrice ?? signal.lastPrice;
  const pnl = signal.leveragedPnlPct ?? (signal.pnlPercent ?? 0) * (signal.leverage ?? 20);
  const status = statusLabel(signal.status);
  const marker = progressPct(signal, price);
  const leverage = signal.leverage ?? 20;

  function signalShareText() {
    return copySignalText({ ...signal, shareUrl: getShareUrl() });
  }

  async function copy() {
    const ok = await copyText(signalShareText());
    if (!ok) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  }

  async function shareSignal() {
    const text = signalShareText();
    const url = getShareUrl();
    if (navigator.share) {
      try {
        await navigator.share({ title: `${signal.symbol} ${signal.direction}`, text, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    const ok = await copyText(text);
    if (!ok) return;
    setShared(true);
    setTimeout(() => setShared(false), 1400);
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
            {(signal.tags?.length ? signal.tags : [
              signal.highVolume ? "High Volume" : "",
              signal.fastMover ? "Fast Mover" : "",
              signal.volumeSurge ? "Volume Surge" : "",
            ].filter(Boolean)).map((tag) => (
              <span key={tag} className={`activity-badge ${tag === "Fast Mover" || tag.startsWith("Whale") ? "hot" : ""}`}>{tag}</span>
            ))}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <div className="badge-row">
            {signal.grade ? <span className={`grade grade-${signal.grade.replace("+", "plus")}`}>{signal.grade}</span> : null}
            <span className={`dir ${signal.direction}`}>{signal.direction}</span>
          </div>
          <div className="num" style={{ marginTop: 6, fontSize: 12 }}>
            Score {signal.score ?? signal.confidence}/100
          </div>
          <div className="num" style={{ marginTop: 4, fontSize: 12 }}>
            R:R {signal.riskReward || "1:1 / 1:2 / 1:3"}
          </div>
          <div className={`pnl-badge ${pnl >= 0 ? "up" : "down"}`}>
            {formatLeveragedPnl(pnl)} {status === "Open" ? "unrealized" : "leveraged PnL"}
          </div>
        </div>
      </div>
      <div className="status-row">
        <span className={`status-badge status-${(signal.status || "ACTIVE").toLowerCase()}`}>{status}</span>
        {signal.status === "TIME_CLOSE" ? <span className="scalp-badge">15m scalping time close</span> : null}
        <span className="hit-time">Opened: {formatTime(signal.createdAt || signal.timestamp)}</span>
        <span className="hit-time">{tradeCloseLabel(signal)}</span>
        {signal.closePrice ? <span className="hit-time">Close {formatPrice(signal.closePrice, signal.priceScale)}</span> : null}
        {signal.tp1HitAt ? <span className="hit-time">TP1 {formatTime(signal.tp1HitAt)}</span> : null}
        {signal.tp2HitAt ? <span className="hit-time">TP2 {formatTime(signal.tp2HitAt)}</span> : null}
        {signal.tp3HitAt ? <span className="hit-time">TP3 {formatTime(signal.tp3HitAt)}</span> : null}
        {signal.slHitAt ? <span className="hit-time">SL {formatTime(signal.slHitAt)}</span> : null}
      </div>
      {signal.slBeyondLiquidation ? (
        <div className="liq-warning">SL is beyond the estimated {leverage}x liquidation price. This stop may not fill before liquidation.</div>
      ) : null}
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
          <span>Leverage</span>
          <strong className="num">{leverage}x</strong>
        </div>
        <div className="level">
          <span>Liquidation</span>
          <strong className="num">{signal.liquidationPrice ? formatPrice(signal.liquidationPrice, signal.priceScale) : "—"}</strong>
        </div>
      </div>
      <div className="confluence-box">
        <strong>Score {signal.score ?? signal.confidence}/100 · Grade {signal.grade ?? "—"} · Why This Signal</strong>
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
          {leverage}x · Opened: {formatTime(signal.createdAt || signal.timestamp)} · {tradeCloseLabel(signal)}
        </span>
        <div className="controls">
          <button className="btn" type="button" onClick={() => setOpen((v) => !v)}>
            {open ? "Hide chart" : "Chart"}
          </button>
          <button className="btn" type="button" onClick={() => shareSignal()}>
            {shared ? "Copied!" : "Share"}
          </button>
          <button className="btn primary" type="button" onClick={copy}>
            {copied ? "Copied" : "Copy Signal"}
          </button>
        </div>
      </div>
    </article>
  );
}
