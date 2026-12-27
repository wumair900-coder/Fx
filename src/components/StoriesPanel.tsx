"use client";

import { useCallback, useEffect, useState } from "react";
import type { SessionUser } from "./AuthControls";
import type { StoryGroup, StoryItem, StoryReply } from "@/lib/community-types";
import { formatKsaDateTime } from "@/lib/ksaTime";

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export default function StoriesPanel({ session }: { session: SessionUser | null }) {
  const [groups, setGroups] = useState<StoryGroup[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [caption, setCaption] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<"image" | "video">("image");
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState<{ group: StoryGroup; index: number } | null>(null);
  const [replies, setReplies] = useState<StoryReply[]>([]);
  const [replyText, setReplyText] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/stories", { cache: "no-store" });
    const json = await readJson<{ groups?: StoryGroup[]; error?: string }>(res);
    if (!res.ok) throw new Error(json.error || "Could not load stories");
    const nextGroups = json.groups || [];
    setGroups(nextGroups);
    return nextGroups;
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/stories", { cache: "no-store" })
      .then((res) => readJson<{ groups?: StoryGroup[]; error?: string }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || "Could not load stories");
        setGroups(json.groups || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load stories");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const current = active ? active.group.stories[active.index] : null;

  const openGroup = (group: StoryGroup) => {
    setActive({ group, index: 0 });
    setReplyText("");
  };

  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    fetch(`/api/stories/${current.id}/replies`, { cache: "no-store" })
      .then((res) => readJson<{ replies?: StoryReply[]; error?: string }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || "Could not load replies");
        setReplies(json.replies || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load replies");
      });
    return () => {
      cancelled = true;
    };
  }, [current]);

  const hoursLeft = current ? `Expires ${formatKsaDateTime(current.expiresAt)}` : "";

  async function postText() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/stories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "text", body: text }),
      });
      const json = await readJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(json.error || "Could not post story");
      setText("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not post story");
    } finally {
      setBusy(false);
    }
  }

  async function postMedia() {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.set("kind", kind);
      form.set("body", caption);
      form.set("file", file);
      const res = await fetch("/api/stories", { method: "POST", body: form });
      const json = await readJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(json.error || "Could not post media story");
      setFile(null);
      setCaption("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not post media story");
    } finally {
      setBusy(false);
    }
  }

  async function like(story: StoryItem) {
    if (!session) {
      setError("Sign in to like stories");
      return;
    }
    const res = await fetch(`/api/stories/${story.id}/like`, { method: story.likedByMe ? "DELETE" : "POST" });
    const json = await readJson<{ error?: string }>(res);
    if (!res.ok) {
      setError(json.error || "Could not update like");
      return;
    }
    const nextGroups = await load();
    setActive((prev) => {
      if (!prev) return prev;
      const group = nextGroups.find((item) => item.userId === prev.group.userId) ?? prev.group;
      return { group, index: Math.min(prev.index, group.stories.length - 1) };
    });
  }

  async function sendReply() {
    if (!current) return;
    const res = await fetch(`/api/stories/${current.id}/replies`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ body: replyText }),
    });
    const json = await readJson<{ error?: string }>(res);
    if (!res.ok) {
      setError(json.error || "Could not reply");
      return;
    }
    setReplyText("");
    const next = await fetch(`/api/stories/${current.id}/replies`, { cache: "no-store" });
    const payload = await readJson<{ replies?: StoryReply[] }>(next);
    setReplies(payload.replies || []);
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
      <div className="story-bar">
        {groups.length ? (
          groups.map((group) => (
            <button key={group.userId} className="story-ring" type="button" onClick={() => openGroup(group)}>
              <span>{group.userName.slice(0, 1).toUpperCase()}</span>
              <small>{group.userName}</small>
            </button>
          ))
        ) : (
          <div className="empty">No live stories yet. Approved stories appear here for 24 hours.</div>
        )}
      </div>

      {session ? (
        <div className="story-compose">
          <label>
            Text story
            <textarea value={text} onChange={(event) => setText(event.target.value)} maxLength={500} rows={3} />
          </label>
          <button className="btn primary" type="button" disabled={busy} onClick={() => postText()}>
            Post text story
          </button>
          <div className="story-media-row">
            <select value={kind} onChange={(event) => setKind(event.target.value as "image" | "video")}>
              <option value="image">Image</option>
              <option value="video">Short video</option>
            </select>
            <input
              type="file"
              accept={kind === "image" ? "image/jpeg,image/png,image/webp,image/gif" : "video/mp4,video/webm"}
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
            <input value={caption} onChange={(event) => setCaption(event.target.value)} placeholder="Caption" maxLength={500} />
            <button className="btn" type="button" disabled={busy || !file} onClick={() => postMedia()}>
              Post {kind}
            </button>
          </div>
          <p className="muted">Image stories max 2 MB. Video stories max 8 MB. Media posts need Premium or VIP. New stories wait for admin approval.</p>
        </div>
      ) : (
        <p className="muted">Sign in to post, like, or reply to stories.</p>
      )}

      {current && active ? (
        <div className="story-modal" role="dialog" aria-modal="true" onClick={() => setActive(null)}>
          <div className="story-viewer" onClick={(event) => event.stopPropagation()}>
            <div className="story-viewer-head">
              <strong>{current.userName}</strong>
              <span className="muted">{hoursLeft}</span>
              <button className="btn" type="button" onClick={() => setActive(null)}>
                Close
              </button>
            </div>
            {current.status === "pending" ? <p className="muted">Waiting for admin approval.</p> : null}
            {current.kind === "text" ? <p className="story-text">{current.body}</p> : null}
            {current.kind === "image" && current.mediaUrl ? <img src={current.mediaUrl} alt={current.body || "Story image"} /> : null}
            {current.kind === "video" && current.mediaUrl ? <video src={current.mediaUrl} controls playsInline /> : null}
            {current.body && current.kind !== "text" ? <p>{current.body}</p> : null}
            <div className="story-actions">
              <button className="btn" type="button" onClick={() => like(current)}>
                {current.likedByMe ? "Liked" : "Like"} · {current.likeCount}
              </button>
              <button
                className="btn"
                type="button"
                disabled={active.index >= active.group.stories.length - 1}
                onClick={() => setActive({ group: active.group, index: active.index + 1 })}
              >
                Next
              </button>
            </div>
            <div className="story-replies">
              {replies.map((reply) => (
                <p key={reply.id}>
                  <strong>{reply.userName}</strong> {reply.body}
                </p>
              ))}
              {session ? (
                <div className="story-reply-row">
                  <input value={replyText} onChange={(event) => setReplyText(event.target.value)} placeholder="Reply to this story" maxLength={280} />
                  <button className="btn primary" type="button" onClick={() => sendReply()}>
                    Reply
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
