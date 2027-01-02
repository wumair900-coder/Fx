"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { appShareMessage, copyText, getShareUrl, telegramShareUrl, whatsappShareUrl } from "@/lib/share";

export const OPEN_SHARE_EVENT = "umair-fx-open-share";

function subscribeNativeShare() {
  return () => {};
}

function nativeShareAvailable() {
  return typeof navigator.share === "function";
}

function nativeShareUnavailable() {
  return false;
}

export default function ShareAppButton() {
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const url = getShareUrl();
  const message = appShareMessage(url);
  const canNativeShare = useSyncExternalStore(subscribeNativeShare, nativeShareAvailable, nativeShareUnavailable);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener(OPEN_SHARE_EVENT, onOpen);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener(OPEN_SHARE_EVENT, onOpen);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  async function copyLink() {
    const ok = await copyText(url);
    if (!ok) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  async function shareViaDevice() {
    if (!navigator.share) return;
    try {
      await navigator.share({
        title: "UMAIR_FX",
        text: message,
        url,
      });
    } catch {
      // User cancelled the native share sheet.
    }
  }

  return (
    <>
      <button className="btn primary share-btn" type="button" onClick={() => setOpen(true)}>
        Share
      </button>
      {open
        ? createPortal(
            <div
              className="install-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="share-title"
              onClick={() => setOpen(false)}
            >
              <div className="install-card share-card" onClick={(event) => event.stopPropagation()}>
                <div className="install-brand">
                  <img className="brand-logo" src="/logo.png" alt="UMAIR_FX logo, the owner holding a phone" width={40} height={40} />
                  <h2 id="share-title">Share UMAIR_FX</h2>
                </div>
                <p>Send the live app link to anyone. No login is required.</p>
                <label className="share-field">
                  <span>App link</span>
                  <input className="num" readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
                </label>
                <p className="share-url-full">{url}</p>
                <div className="share-actions">
                  <button className="btn primary" type="button" onClick={() => copyLink()}>
                    {copied ? "Copied!" : "Copy Link"}
                  </button>
                  {canNativeShare ? (
                    <button className="btn" type="button" onClick={() => shareViaDevice()}>
                      Share via Device
                    </button>
                  ) : null}
                  <a className="btn" href={whatsappShareUrl(message)} target="_blank" rel="noreferrer">
                    WhatsApp
                  </a>
                  <a className="btn" href={telegramShareUrl(url, message)} target="_blank" rel="noreferrer">
                    Telegram
                  </a>
                </div>
                <button className="btn" type="button" onClick={() => setOpen(false)}>
                  Close
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
