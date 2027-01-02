"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export const BRAND_POSTER_SRC = "/brand/umair-fx-poster.webp";
export const BRAND_POSTER_ALT =
  "UMAIR_FX poster showing the owner holding a phone, the UMAIR_FX title, and No Financial Advice";

type BrandLogoProps = {
  variant: "header" | "footer" | "dialog";
  expandable?: boolean;
};

export default function BrandLogo({ variant, expandable = variant !== "dialog" }: BrandLogoProps) {
  const [open, setOpen] = useState(false);
  const className = variant === "footer" ? "footer-logo" : variant === "dialog" ? "dialog-logo" : "brand-logo";
  const width = variant === "dialog" ? 140 : variant === "footer" ? 44 : 56;
  const height = Math.round((width * 1280) / 860);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const image = (
    <img className={className} src={BRAND_POSTER_SRC} alt={BRAND_POSTER_ALT} width={width} height={height} />
  );

  return (
    <>
      {expandable ? (
        <button
          className="logo-open"
          type="button"
          onClick={() => setOpen(true)}
          aria-label="View the full UMAIR_FX poster"
        >
          {image}
        </button>
      ) : (
        image
      )}
      {open
        ? createPortal(
            <div
              className="poster-lightbox"
              role="dialog"
              aria-modal="true"
              aria-label="UMAIR_FX poster"
              onClick={() => setOpen(false)}
            >
              <button className="btn poster-lightbox-close" type="button" onClick={() => setOpen(false)}>
                Close
              </button>
              <img
                className="poster-lightbox-image"
                src={BRAND_POSTER_SRC}
                alt={BRAND_POSTER_ALT}
                onClick={(event) => event.stopPropagation()}
              />
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
