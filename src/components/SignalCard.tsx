"use client";

import { useState } from "react";
import CandlestickChart from "./CandlestickChart";
import { copySignalText, formatChangePct, formatPct, formatPrice, formatTime } from "@/lib/format";
import type { Signal, Timeframe } from "@/lib/types";

export default function SignalCard({
  signal,
  defaultOpen = false,
}: {
  signal: Signal;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [tf, setTf] = useState<Timeframe>(signal.timeframe);
  const [copied, setCopied] = useState(false);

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
            {formatPrice(signal.lastPrice, signal.priceScale)} · {formatChangePct(signal.change24h)} · {signal.timeframe}
          </div>
        </div>
        <div style={{ textAlign: "right" }}>
          <span className={`dir ${signal.direction}`}>{signal.direction}</span>
          <div className="num" style={{ marginTop: 6, fontSize: 12 }}>
            {signal.confidence}% conf
          </div>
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
          <span>Stop loss</span>
          <strong className="num down">
            {formatPrice(signal.sl, signal.priceScale)} ({formatPct(-Math.abs(signal.slPct) / 100)})
          </strong>
        </div>
        <div className="level">
          <span>TP1</span>
          <strong className="num up">
            {formatPrice(signal.tp1, signal.priceScale)} ({formatPct(signal.tp1Pct / 100)})
          </strong>
        </div>
        <div className="level">
          <span>TP2</span>
          <strong className="num up">
            {formatPrice(signal.tp2, signal.priceScale)} ({formatPct(signal.tp2Pct / 100)})
          </strong>
        </div>
        <div className="level">
          <span>TP3 / R:R</span>
          <strong className="num up">
            {formatPrice(signal.tp3, signal.priceScale)} · {signal.rr.toFixed(2)}
          </strong>
        </div>
      </div>
      <ul className="reasons">
        {(signal.reasons || []).map((reason) => (
          <li key={reason}>{reason}</li>
        ))}
      </ul>
      {open ? (
        <CandlestickChart symbol={signal.symbol} timeframe={tf} onTimeframe={setTf} signal={signal} />
      ) : null}
      <div className="card-actions">
        <span className="num" style={{ color: "var(--muted)", fontSize: 11 }}>
          Lev {signal.leverageMin}–{signal.leverageMax}x · {formatTime(signal.timestamp)}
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
