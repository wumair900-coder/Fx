"use client";

import { useState } from "react";
import CandlestickChart from "./CandlestickChart";
import ErrorBoundary from "./ErrorBoundary";
import OutcomeBadge from "./OutcomeBadge";
import { copySignalText, formatChangePct, formatCompact, formatPct, formatPrice, formatTime, tradeCloseLabel } from "@/lib/format";
import { copyText, getShareUrl } from "@/lib/share";
import { formatLeveragedPnl } from "@/lib/leverage";
import type { ChartTimeframe, Signal } from "@/lib/types";
import { EXPECTED_DURATION } from "@/lib/types";

function formatIndicator(value: number | undefined, digits?: number) {
  if (value == null || !Number.isFinite(value)) return "—";
  if (digits != null) return value.toFixed(digits);
  return formatPrice(value);
}

export default function SignalCard({
  signal,
  defaultOpen = false,
  onFullChart,
}: {
  signal: Signal;
  defaultOpen?: boolean;
  onFullChart?: () => void;
}) {
  const [chartOpen, setChartOpen] = useState(defaultOpen);
  const [tf, setTf] = useState<ChartTimeframe>(signal.timeframe);
  const [copied, setCopied] = useState(false);
  const [shared, setShared] = useState(false);
  const [detail, setDetail] = useState<Signal | null>(null);
  const view = detail ?? signal;
  const price = signal.currentPrice ?? signal.lastPrice;
  const pnl = signal.leveragedPnlPct ?? (signal.pnlPercent ?? 0) * (signal.leverage ?? 20);
  const leverage = signal.leverage ?? 20;
  const recommended = signal.recommendedLeverage ?? leverage;
  const duration = signal.expectedDuration ?? EXPECTED_DURATION[signal.timeframe];
  const trend = signal.trendDirection ?? "NEUTRAL";
  const indicators = view.indicators ?? ({} as Signal["indicators"]);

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
    <article className={`card signal-card ${signal.direction === "LONG" ? "long" : "short"}`}>
      <div className="signal-card-top">
        <div className="signal-card-id">
          <div className="pair">{signal.symbol.replace("_", "")}</div>
          <div className="signal-card-meta">
            <span className="tf-chip">{signal.timeframe}</span>
            <span className={`dir ${signal.direction}`}>{signal.direction}</span>
            {signal.grade ? <span className={`grade grade-${signal.grade.replace("+", "plus")}`}>{signal.grade}</span> : null}
          </div>
          <div className="num signal-live-line">
            Live {formatPrice(price, signal.priceScale)} · {formatChangePct(signal.change24h)}
          </div>
        </div>
        <OutcomeBadge signal={signal} large />
      </div>

      <div className="signal-card-chartbar">
        <button className="btn primary live-chart-btn" type="button" onClick={() => setChartOpen((open) => !open)}>
          {chartOpen ? "Hide Chart" : "Live Chart"}
        </button>
        {onFullChart ? (
          <button className="btn" type="button" onClick={onFullChart}>
            Full Chart
          </button>
        ) : null}
        <strong className={`num signal-pnl ${pnl >= 0 ? "up" : "down"}`}>{formatLeveragedPnl(pnl)}</strong>
      </div>

      <div className="levels signal-levels">
        <div className="level">
          <span>Entry</span>
          <strong className="num">{formatPrice(signal.entry, signal.priceScale)}</strong>
        </div>
        <div className="level">
          <span>TP1 {signal.tp1HitAt ? "✓" : ""}</span>
          <strong className="num up">{formatPrice(signal.tp1, signal.priceScale)}</strong>
        </div>
        <div className="level">
          <span>TP2 {signal.tp2HitAt ? "✓" : ""}</span>
          <strong className="num up">{formatPrice(signal.tp2, signal.priceScale)}</strong>
        </div>
        <div className="level">
          <span>TP3 {signal.tp3HitAt ? "✓" : ""}</span>
          <strong className="num up">{formatPrice(signal.tp3, signal.priceScale)}</strong>
        </div>
        <div className="level">
          <span>SL {signal.slHitAt ? "✓" : ""}</span>
          <strong className="num down">{formatPrice(signal.sl, signal.priceScale)}</strong>
        </div>
        <div className="level">
          <span>Score / Grade</span>
          <strong className="num">
            {signal.score ?? signal.confidence}/100 · {signal.grade ?? "—"}
          </strong>
          <span className="muted score-note">Confluence score, not a win probability</span>
        </div>
      </div>

      {signal.slBeyondLiquidation ? (
        <div className="liq-warning">SL is beyond the estimated {leverage}x liquidation price. This stop may not fill before liquidation.</div>
      ) : null}

      {chartOpen ? (
        <ErrorBoundary label={`chart ${signal.symbol}`} fallback={<div className="chart-fallback">Chart unavailable for {signal.symbol}. The signal levels above are still valid.</div>}>
          <CandlestickChart
            key={`${signal.symbol}-${tf}`}
            symbol={signal.symbol}
            timeframe={tf}
            onTimeframe={setTf}
            signal={signal}
            initialCandles={tf === signal.timeframe ? signal.candles : undefined}
            onFullChart={onFullChart}
            height={240}
          />
        </ErrorBoundary>
      ) : null}

      <details
        className="signal-analysis"
        onToggle={(event) => {
          if (!event.currentTarget.open || detail || (signal.reasons && signal.reasons.length)) return;
          void fetch(`/api/signals/${encodeURIComponent(signal.id)}`, { cache: "no-store" })
            .then((res) => res.json() as Promise<{ signal?: Signal }>)
            .then((json) => {
              if (json.signal) setDetail(json.signal);
            })
            .catch(() => undefined);
        }}
      >
        <summary>Indicators & Analysis</summary>
        <div className="status-row">
          <span className="hit-time">Opened: {formatTime(signal.createdAt || signal.timestamp)}</span>
          <span className="hit-time">{tradeCloseLabel(signal)}</span>
          {signal.closePrice ? <span className="hit-time">Close {formatPrice(signal.closePrice, signal.priceScale)}</span> : null}
          {signal.tp1HitAt ? <span className="hit-time">TP1 {formatTime(signal.tp1HitAt)}</span> : null}
          {signal.tp2HitAt ? <span className="hit-time">TP2 {formatTime(signal.tp2HitAt)}</span> : null}
          {signal.tp3HitAt ? <span className="hit-time">TP3 {formatTime(signal.tp3HitAt)}</span> : null}
          {signal.slHitAt ? <span className="hit-time">SL {formatTime(signal.slHitAt)}</span> : null}
        </div>
        <div className="activity-row" style={{ padding: "0 12px 8px" }}>
          <span className="num">24h Vol ${formatCompact(signal.amount24 ?? 0)}</span>
          <span className={`num ${signal.change24h >= 0 ? "up" : "down"}`}>Move {formatChangePct(signal.change24h)}</span>
          {(view.tags?.length ? view.tags : [
            signal.highVolume ? "High Volume" : "",
            signal.fastMover ? "Fast Mover" : "",
            signal.volumeSurge ? "Volume Surge" : "",
          ].filter(Boolean)).map((tag) => (
            <span key={tag} className={`activity-badge ${tag === "Fast Mover" || tag.startsWith("Whale") ? "hot" : ""}`}>{tag}</span>
          ))}
        </div>
        <div className="levels">
          <div className="level">
            <span>Zone</span>
            <strong className="num">
              {formatPrice(signal.entryLow, signal.priceScale)} – {formatPrice(signal.entryHigh, signal.priceScale)}
            </strong>
          </div>
          <div className="level">
            <span>TP1 move</span>
            <strong className="num up">{formatPct(signal.tp1Pct / 100)}</strong>
          </div>
          <div className="level">
            <span>SL move</span>
            <strong className="num down">{formatPct(-Math.abs(signal.slPct) / 100)}</strong>
          </div>
          <div className="level">
            <span>Leverage</span>
            <strong className="num">{leverage}x · rec {recommended}x</strong>
          </div>
          <div className="level">
            <span>R:R</span>
            <strong className="num">{signal.riskReward || signal.rr.toFixed(2)}</strong>
          </div>
          <div className="level">
            <span>Expected duration</span>
            <strong className="num">{duration}</strong>
          </div>
          <div className="level">
            <span>Market trend</span>
            <strong className={trend === "BULLISH" ? "up" : trend === "BEARISH" ? "down" : ""}>{trend}</strong>
          </div>
          <div className="level">
            <span>Liquidation</span>
            <strong className="num">{signal.liquidationPrice ? formatPrice(signal.liquidationPrice, signal.priceScale) : "—"}</strong>
          </div>
        </div>
        <div className="confluence-box">
          <strong>Why This Signal</strong>
          {view.analysis ? <p className="analysis-copy">{view.analysis}</p> : null}
          <ul className="reasons">
            {(view.reasons || []).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <div className="indicator-grid">
            <span>RSI {formatIndicator(indicators.rsi14, 1)}</span>
            <span>MACD {formatIndicator(indicators.macd)}</span>
            <span>EMA9 {formatIndicator(indicators.ema9)}</span>
            <span>EMA21 {formatIndicator(indicators.ema21)}</span>
            <span>EMA50 {formatIndicator(indicators.ema50)}</span>
            <span>EMA200 {formatIndicator(indicators.ema200)}</span>
            <span>VWAP {formatIndicator(indicators.vwap)}</span>
            <span>ATR {formatIndicator(indicators.atr14)}</span>
            <span>ADX {formatIndicator(indicators.adx14, 1)}</span>
            <span>Stoch RSI {formatIndicator(indicators.stochRsiK, 1)}</span>
            <span>Supertrend {formatIndicator(indicators.supertrend)}</span>
            <span>BB {formatIndicator(indicators.bbLower)} / {formatIndicator(indicators.bbUpper)}</span>
            <span>S/R {formatIndicator(indicators.support)} / {formatIndicator(indicators.resistance)}</span>
            <span>Fib 61.8 {formatIndicator(indicators.fib618)}</span>
            <span>VP POC {formatIndicator(indicators.volumePoc)}</span>
          </div>
        </div>
      </details>

      <div className="card-actions">
        <span className="num" style={{ color: "var(--muted)", fontSize: 11 }}>
          {leverage}x · Opened: {formatTime(signal.createdAt || signal.timestamp)} · {tradeCloseLabel(signal)}
        </span>
        <div className="controls">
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
