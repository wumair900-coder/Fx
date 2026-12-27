"use client";

import { useMemo, useState } from "react";
import type { SessionUser } from "../AuthControls";
import SignalStoryCard from "./SignalStoryCard";
import { compressStoryImage, readJson } from "@/lib/storyClient";
import { STORY_GRADIENTS, type SignalSnapshot, type StoryGradient } from "@/lib/community-types";
import type { Signal } from "@/lib/types";

type ComposerKind = "image" | "text" | "signal";

function snapshotFromSignal(signal: Signal): SignalSnapshot {
  return {
    symbol: signal.symbol,
    direction: signal.direction,
    timeframe: signal.timeframe,
    entry: signal.entry,
    tp1: signal.tp1,
    tp2: signal.tp2,
    tp3: signal.tp3,
    sl: signal.sl,
    leverage: signal.leverage ?? 20,
    timestamp: signal.timestamp || signal.createdAt || new Date().toISOString(),
    priceScale: signal.priceScale || 4,
  };
}

export default function StoryComposer({
  session,
  signals,
  onClose,
  onPosted,
}: {
  session: SessionUser | null;
  signals: Signal[];
  onClose: () => void;
  onPosted: () => Promise<void> | void;
}) {
  const [kind, setKind] = useState<ComposerKind>("text");
  const [text, setText] = useState("");
  const [caption, setCaption] = useState("");
  const [gradient, setGradient] = useState<StoryGradient>("emerald");
  const [imageData, setImageData] = useState<string | null>(null);
  const [signalId, setSignalId] = useState(signals[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSignal = useMemo(
    () => signals.find((signal) => signal.id === signalId) ?? signals[0] ?? null,
    [signalId, signals],
  );

  async function onPickFile(file: File | null) {
    if (!file) return;
    setError(null);
    try {
      setImageData(await compressStoryImage(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read image");
    }
  }

  async function post() {
    if (!session) {
      setError("Sign in from the top bar to post your status.");
      return;
    }
    if (kind === "text" && !text.trim()) {
      setError("Write a status before posting.");
      return;
    }
    if (kind === "image" && !imageData) {
      setError("Choose an image to post.");
      return;
    }
    if (kind === "signal" && !imageData && !selectedSignal) {
      setError("Pick a live signal or upload a signal screenshot.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload =
        kind === "text"
          ? { kind, body: text, caption: caption || undefined, bgGradient: gradient }
          : kind === "image"
            ? { kind, imageData, caption }
            : {
                kind,
                imageData: imageData || undefined,
                caption,
                signalSnapshot: selectedSignal ? snapshotFromSignal(selectedSignal) : undefined,
              };
      const res = await fetch("/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await readJson<{ error?: string }>(res);
      if (res.status === 401) throw new Error("Sign in from the top bar to post your status.");
      if (!res.ok) throw new Error(json.error || "Could not post story");
      await onPosted();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not post story");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fx-story-composer-modal" role="dialog" aria-modal="true" aria-labelledby="story-composer-title">
      <div className="fx-story-composer">
        <div className="fx-story-composer-head">
          <h2 id="story-composer-title">Add Status</h2>
          <button className="btn" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        {!session ? <p className="muted">Sign in from the top bar to post a 24-hour status.</p> : null}
        <div className="fx-story-kind-row">
          {(
            [
              ["text", "Text"],
              ["image", "Image"],
              ["signal", "Signal"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} className={`pill ${kind === id ? "cached" : ""}`} type="button" onClick={() => setKind(id)}>
              {label}
            </button>
          ))}
        </div>

        {kind === "text" ? (
          <>
            <div className={`fx-story-preview gradient-${gradient}`}>
              <p>{text || "Your status preview"}</p>
            </div>
            <textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={500} rows={4} placeholder="Write a status" />
            <div className="fx-story-gradients">
              {STORY_GRADIENTS.map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`fx-gradient-swatch gradient-${item} ${gradient === item ? "active" : ""}`}
                  onClick={() => setGradient(item)}
                  aria-label={`${item} background`}
                />
              ))}
            </div>
          </>
        ) : null}

        {kind === "image" ? (
          <>
            <input type="file" accept="image/*" onChange={(event) => onPickFile(event.target.files?.[0] ?? null)} />
            {imageData ? <img className="fx-story-preview-image" src={imageData} alt="Story preview" /> : <div className="fx-story-preview empty">Image preview</div>}
          </>
        ) : null}

        {kind === "signal" ? (
          <>
            <label>
              Live UMAIR_FX signal
              <select value={selectedSignal?.id ?? ""} onChange={(event) => setSignalId(event.target.value)}>
                {signals.length ? (
                  signals.map((signal) => (
                    <option key={signal.id} value={signal.id}>
                      {signal.symbol} {signal.direction} {signal.timeframe}
                    </option>
                  ))
                ) : (
                  <option value="">No live signals loaded</option>
                )}
              </select>
            </label>
            {selectedSignal ? <SignalStoryCard snapshot={snapshotFromSignal(selectedSignal)} /> : null}
            <p className="muted">Or upload a signal screenshot</p>
            <input type="file" accept="image/*" onChange={(event) => onPickFile(event.target.files?.[0] ?? null)} />
            {imageData ? <img className="fx-story-preview-image" src={imageData} alt="Signal screenshot preview" /> : null}
          </>
        ) : null}

        <label>
          Caption (optional)
          <input value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={280} placeholder="Add a caption" />
        </label>
        {error ? <div className="error-banner">{error}</div> : null}
        <button className="btn primary" type="button" disabled={busy || !session} onClick={() => post()}>
          {busy ? "Posting…" : "Post status"}
        </button>
      </div>
    </div>
  );
}
