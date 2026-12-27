"use client";

import { formatPrice } from "@/lib/format";
import { formatKsaDateTime } from "@/lib/ksaTime";
import type { SignalSnapshot } from "@/lib/community-types";

export default function SignalStoryCard({ snapshot }: { snapshot: SignalSnapshot }) {
  const scale = snapshot.priceScale || 4;
  return (
    <article className={`fx-signal-story ${snapshot.direction === "LONG" ? "long" : "short"}`}>
      <header>
        <span className="fx-signal-brand">UMAIR_FX</span>
        <span className={`fx-signal-dir ${snapshot.direction}`}>{snapshot.direction}</span>
      </header>
      <h3>
        {snapshot.symbol.replace("_", "")} · {snapshot.timeframe}
      </h3>
      <dl>
        <div>
          <dt>Entry</dt>
          <dd className="num">{formatPrice(snapshot.entry, scale)}</dd>
        </div>
        <div>
          <dt>TP1</dt>
          <dd className="num">{formatPrice(snapshot.tp1, scale)}</dd>
        </div>
        <div>
          <dt>TP2</dt>
          <dd className="num">{formatPrice(snapshot.tp2, scale)}</dd>
        </div>
        <div>
          <dt>TP3</dt>
          <dd className="num">{formatPrice(snapshot.tp3, scale)}</dd>
        </div>
        <div>
          <dt>SL</dt>
          <dd className="num">{formatPrice(snapshot.sl, scale)}</dd>
        </div>
        <div>
          <dt>Leverage</dt>
          <dd className="num">{snapshot.leverage}x</dd>
        </div>
      </dl>
      <p className="fx-signal-time">{formatKsaDateTime(snapshot.timestamp)}</p>
    </article>
  );
}
