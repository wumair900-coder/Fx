"use client";

import { useState } from "react";
import type { SessionUser } from "./AuthControls";
import HomeStories from "./stories/HomeStories";
import type { Signal } from "@/lib/types";

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export default function StoriesPanel({
  session,
  signals = [],
}: {
  session: SessionUser | null;
  signals?: Signal[];
}) {
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  async function postVideo() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("kind", "video");
      form.set("body", caption);
      form.set("file", file);
      const res = await fetch("/api/stories", { method: "POST", body: form });
      const json = await readJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(json.error || "Could not post media story");
      setFile(null);
      setCaption("");
      setReloadKey((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not post media story");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="phase3-panel">
      <div className="section-head">
        <div>
          <h2>Stories</h2>
          <p>Share a 24-hour trading setup or market update. Stories disappear after one day.</p>
        </div>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
      <HomeStories key={reloadKey} session={session} signals={signals} compact={false} />

      {session ? (
        <div className="story-compose">
          <div className="story-media-row">
            <input
              type="file"
              accept="video/mp4,video/webm"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <input value={caption} onChange={(event) => setCaption(event.target.value)} placeholder="Caption" maxLength={500} />
            <button className="btn" type="button" disabled={busy || !file} onClick={() => postVideo()}>
              Post video
            </button>
          </div>
          <p className="muted">Video stories max 8 MB and need Premium or VIP. Image, text, and signal statuses use the + button and last 24 hours.</p>
        </div>
      ) : (
        <p className="muted">Sign in to post, like, or reply to stories.</p>
      )}
    </section>
  );
}
