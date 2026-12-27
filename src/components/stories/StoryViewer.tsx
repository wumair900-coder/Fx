"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import type { SessionUser } from "../AuthControls";
import SignalStoryCard from "./SignalStoryCard";
import { formatKsaShortDateTime } from "@/lib/ksaTime";
import { remainingStoryHours } from "@/lib/story-validate";
import { STORY_SLIDE_MS, type StoryGroup, type StoryItem, type StoryReply } from "@/lib/community-types";
import { getStoryVisitorId, markLocalStoryViewed, readJson } from "@/lib/storyClient";

export default function StoryViewer({
  group,
  startIndex = 0,
  session,
  onClose,
  onChanged,
}: {
  group: StoryGroup;
  startIndex?: number;
  session: SessionUser | null;
  onClose: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const [index, setIndex] = useState(startIndex);
  const [progress, setProgress] = useState(0);
  const [paused, setPaused] = useState(false);
  const [viewerCount, setViewerCount] = useState<number | null>(
    group.stories[startIndex]?.viewedByMe ? group.stories[startIndex]?.viewerCount ?? 0 : null,
  );
  const [replies, setReplies] = useState<StoryReply[]>([]);
  const [replyText, setReplyText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const holdTimer = useRef<number | null>(null);
  const holding = useRef(false);
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const current = group.stories[index] ?? null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") setIndex((value) => Math.min(group.stories.length - 1, value + 1));
      if (event.key === "ArrowLeft") setIndex((value) => Math.max(0, value - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [group.stories.length, onClose]);

  useEffect(() => {
    if (!current) return;
    let cancelled = false;
    markLocalStoryViewed(current.id);
    fetch(`/api/stories/${current.id}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId: getStoryVisitorId() }),
    })
      .then((res) => readJson<{ viewerCount?: number }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (!cancelled && res.ok && typeof json.viewerCount === "number") setViewerCount(json.viewerCount);
        else if (!cancelled) setViewerCount(current.viewerCount);
      })
      .catch(() => {
        if (!cancelled) setViewerCount(current.viewerCount);
      });
    fetch(`/api/stories/${current.id}/replies`, { cache: "no-store" })
      .then((res) => readJson<{ replies?: StoryReply[] }>(res))
      .then((json) => {
        if (!cancelled) setReplies(json.replies || []);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [current]);

  useEffect(() => {
    if (!current || paused) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const next = Math.min(1, (Date.now() - started) / STORY_SLIDE_MS);
      setProgress(next);
      if (next >= 1) {
        window.clearInterval(timer);
        if (index >= group.stories.length - 1) onClose();
        else {
          const upcoming = group.stories[index + 1];
          setIndex(index + 1);
          setProgress(0);
          setViewerCount(upcoming?.viewedByMe ? upcoming.viewerCount : null);
        }
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [current, paused, index, group.stories, onClose]);

  if (!current) return null;

  const go = (next: number) => {
    if (next < 0) {
      onClose();
      return;
    }
    if (next >= group.stories.length) {
      onClose();
      return;
    }
    const story = group.stories[next];
    setIndex(next);
    setProgress(0);
    setViewerCount(story?.viewedByMe ? story.viewerCount : null);
  };

  const onPointerDown = () => {
    holding.current = false;
    holdTimer.current = window.setTimeout(() => {
      holding.current = true;
      setPaused(true);
    }, 160);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (holdTimer.current) window.clearTimeout(holdTimer.current);
    if (holding.current) {
      holding.current = false;
      setPaused(false);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left;
    if (x < rect.width / 3) go(index - 1);
    else go(index + 1);
  };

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
    await onChanged();
  }

  async function sendReply() {
    if (!current || !session) return;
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

  async function removeStory() {
    if (!current) return;
    const res = await fetch(`/api/stories/${current.id}`, { method: "DELETE" });
    const json = await readJson<{ error?: string }>(res);
    if (!res.ok) {
      setError(json.error || "Could not delete story");
      return;
    }
    await onChanged();
    onClose();
  }

  const canDelete = Boolean(session && (session.id === current.userId || session.role === "owner" || session.role === "admin"));
  const hoursLeft = remainingStoryHours(current.expiresAt);

  return (
    <div
      className="fx-story-viewer"
      role="dialog"
      aria-modal="true"
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onTouchStart={(event) => {
        const touch = event.changedTouches[0];
        touchStart.current = { x: touch.clientX, y: touch.clientY };
      }}
      onTouchEnd={(event) => {
        const start = touchStart.current;
        const touch = event.changedTouches[0];
        if (!start) return;
        const dy = touch.clientY - start.y;
        const dx = Math.abs(touch.clientX - start.x);
        if (dy > 80 && dx < 60) onClose();
      }}
    >
      <div className="fx-story-progress">
        {group.stories.map((story, storyIndex) => (
          <span key={story.id}>
            <i style={{ width: storyIndex < index ? "100%" : storyIndex === index ? `${progress * 100}%` : "0%" }} />
          </span>
        ))}
      </div>
      <div className="fx-story-viewer-head">
        <div className="fx-story-viewer-author">
          <span>{current.userName.slice(0, 1).toUpperCase()}</span>
          <div>
            <strong>{current.userName}</strong>
            <small>
              {formatKsaShortDateTime(current.createdAt)} · {hoursLeft}h left
            </small>
          </div>
        </div>
        <div className="fx-story-viewer-tools">
          <span className="fx-story-views" aria-label={viewerCount == null ? "Loading views" : `${viewerCount} ${viewerCount === 1 ? "view" : "views"}`}>
            ◉ {viewerCount == null ? "…" : `${viewerCount} ${viewerCount === 1 ? "view" : "views"}`}
          </span>
          {canDelete ? (
            <button
              className="btn"
              type="button"
              onPointerDown={(event) => event.stopPropagation()}
              onPointerUp={(event) => event.stopPropagation()}
              onClick={() => removeStory()}
            >
              Delete
            </button>
          ) : null}
          <button
            className="fx-story-close"
            type="button"
            aria-label="Close story"
            onPointerDown={(event) => event.stopPropagation()}
            onPointerUp={(event) => event.stopPropagation()}
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      <div className="fx-story-stage">
        {current.status === "pending" ? <p className="fx-story-pending">Waiting for admin approval.</p> : null}
        {current.kind === "text" ? (
          <div className={`fx-story-text-slide gradient-${current.bgGradient || "emerald"}`}>
            <p>{current.body}</p>
          </div>
        ) : null}
        {current.kind === "image" && current.mediaUrl ? <img src={current.mediaUrl} alt={current.caption || current.body || "Story image"} /> : null}
        {current.kind === "video" && current.mediaUrl ? <video src={current.mediaUrl} autoPlay muted playsInline /> : null}
        {current.kind === "signal" && current.signalSnapshot ? <SignalStoryCard snapshot={current.signalSnapshot} /> : null}
        {current.kind === "signal" && !current.signalSnapshot && current.mediaUrl ? (
          <img src={current.mediaUrl} alt={current.caption || "Signal screenshot"} />
        ) : null}
      </div>

      {(current.caption || (current.kind !== "text" && current.body)) ? (
        <p className="fx-story-caption">{current.caption || current.body}</p>
      ) : null}

      <div
        className="fx-story-social"
        onPointerDown={(event) => event.stopPropagation()}
        onPointerUp={(event) => event.stopPropagation()}
      >
        {error ? <div className="error-banner">{error}</div> : null}
        <button className="btn" type="button" onClick={() => like(current)}>
          {current.likedByMe ? "Liked" : "Like"} · {current.likeCount}
        </button>
        <div className="fx-story-replies">
          {replies.slice(-3).map((reply) => (
            <p key={reply.id}>
              <strong>{reply.userName}</strong> {reply.body}
            </p>
          ))}
          {session ? (
            <div className="story-reply-row">
              <input value={replyText} onChange={(event) => setReplyText(event.target.value)} placeholder="Reply" maxLength={280} />
              <button className="btn primary" type="button" onClick={() => sendReply()}>
                Reply
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
