"use client";

import { useState } from "react";

const ALT =
  "UMAIR_FX poster: the owner holding a phone, gold UMAIR_FX title with a crown, candlestick chart graphics, and a No Financial Advice warning";

export default function HeroBanner() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <section className="hero-banner" aria-label="UMAIR_FX brand banner">
        <button className="hero-banner-hit" type="button" onClick={() => setOpen(true)}>
          <picture className="hero-banner-wide">
            <source srcSet="/brand/umair-fx-banner-wide.webp" type="image/webp" />
            <img src="/brand/umair-fx-banner-wide.jpg" alt={ALT} width={1600} height={320} />
          </picture>
          <span className="hero-banner-compact">
            <picture>
              <source srcSet="/brand/umair-fx-poster.webp" type="image/webp" />
              <img src="/brand/umair-fx-poster.jpg" alt={ALT} width={860} height={1280} />
            </picture>
            <span className="hero-banner-copy">
              <strong>UMAIR_FX</strong>
              <span>MEXC Futures signals</span>
              <span className="hero-banner-disclaimer">No Financial Advice</span>
              <span className="hero-banner-hint">Tap to view the full poster</span>
            </span>
          </span>
          <span className="hero-banner-disclaimer hero-banner-disclaimer-wide">No Financial Advice</span>
          <span className="hero-banner-hint hero-banner-hint-wide">Tap to view the full poster</span>
        </button>
      </section>
      {open ? (
        <div className="hero-poster-modal" role="dialog" aria-modal="true" aria-label="Full UMAIR_FX poster">
          <button className="hero-poster-close" type="button" onClick={() => setOpen(false)}>
            Close
          </button>
          <picture>
            <source srcSet="/brand/umair-fx-poster.webp" type="image/webp" />
            <img src="/brand/umair-fx-poster.jpg" alt={ALT} width={860} height={1280} />
          </picture>
          <p className="hero-poster-disclaimer">No Financial Advice</p>
        </div>
      ) : null}
    </>
  );
}
