"use client";

import { useCallback, useEffect, useState } from "react";
import type { SessionUser } from "./AuthControls";
import type { ChatMessage, ChatRoom } from "@/lib/community-types";
import { formatKsaDateTime } from "@/lib/ksaTime";

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export default function CommunityChat({ session }: { session: SessionUser | null }) {
  const [rooms, setRooms] = useState<ChatRoom[]>([]);
  const [roomId, setRoomId] = useState("GENERAL");
  const [pair, setPair] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);

  const loadRooms = useCallback(async () => {
    const res = await fetch("/api/chat/rooms", { cache: "no-store" });
    const json = await readJson<{ rooms?: ChatRoom[]; error?: string }>(res);
    if (!res.ok) throw new Error(json.error || "Could not load rooms");
    setRooms(json.rooms || []);
  }, []);

  const loadMessages = useCallback(async (id = roomId) => {
    const res = await fetch(`/api/chat/messages?room=${encodeURIComponent(id)}`, { cache: "no-store" });
    const json = await readJson<{ messages?: ChatMessage[]; error?: string }>(res);
    if (!res.ok) throw new Error(json.error || "Could not load messages");
    setMessages(json.messages || []);
  }, [roomId]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/chat/rooms", { cache: "no-store" })
      .then((res) => readJson<{ rooms?: ChatRoom[]; error?: string }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || "Could not load rooms");
        setRooms(json.rooms || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load rooms");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const tick = () => {
      fetch(`/api/chat/messages?room=${encodeURIComponent(roomId)}`, { cache: "no-store" })
        .then((res) => readJson<{ messages?: ChatMessage[]; error?: string }>(res).then((json) => ({ res, json })))
        .then(({ res, json }) => {
          if (cancelled) return;
          if (!res.ok) {
            setMessages([]);
            setLocked(res.status === 403 || res.status === 401);
            throw new Error(json.error || "Could not load messages");
          }
          setLocked(false);
          setMessages(json.messages || []);
          setError(null);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Could not load messages");
        });
    };
    tick();
    const timer = window.setInterval(tick, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [roomId]);

  async function openPair() {
    const room = pair.trim().toUpperCase().replace("/", "_");
    const id = room.endsWith("_USDT") ? room : `${room}_USDT`;
    const res = await fetch("/api/chat/rooms", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ roomId: id }),
    });
    const json = await readJson<{ room?: ChatRoom; error?: string }>(res);
    if (!res.ok || !json.room) {
      setError(json.error || "Could not open pair room");
      return;
    }
    await loadRooms();
    setRoomId(json.room.id);
    setPair("");
    setError(null);
  }

  async function send() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId, body: text }),
      });
      const json = await readJson<{ error?: string }>(res);
      if (!res.ok) throw new Error(json.error || "Could not send message");
      setText("");
      await loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send message");
    } finally {
      setBusy(false);
    }
  }

  async function report(message: ChatMessage) {
    const reason = window.prompt("Why are you reporting this message?");
    if (!reason) return;
    const res = await fetch("/api/chat/report", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: message.id, reason }),
    });
    const json = await readJson<{ error?: string }>(res);
    if (!res.ok) setError(json.error || "Could not report message");
  }

  async function block(message: ChatMessage) {
    const res = await fetch("/api/chat/block", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: message.userId }),
    });
    const json = await readJson<{ error?: string }>(res);
    if (!res.ok) {
      setError(json.error || "Could not block user");
      return;
    }
    await loadMessages();
  }

  return (
    <section className="phase3-panel chat-panel">
      <div className="section-head">
        <div>
          <h2>Community Chat</h2>
          <p>Public GENERAL chat, coin rooms, and VIP LONG/SHORT signal discussion. Messages refresh live from the database.</p>
        </div>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
      <div className="chat-layout">
        <aside className="chat-rooms">
          {rooms.map((room) => (
            <button
              key={room.id}
              type="button"
              className={room.id === roomId ? "active" : ""}
              onClick={() => {
                setRoomId(room.id);
                setMessages([]);
                setLocked(false);
                setError(null);
              }}
            >
              <strong>{room.title}</strong>
              <small>{room.minTier === "free" ? "Free" : room.minTier === "vip" ? "VIP" : "Premium"}</small>
            </button>
          ))}
          <div className="chat-pair">
            <input value={pair} onChange={(event) => setPair(event.target.value)} placeholder="Open pair, e.g. DOGE" />
            <button className="btn" type="button" onClick={() => openPair()}>
              Open
            </button>
          </div>
        </aside>
        <div className="chat-thread">
          <div className="chat-messages">
            {locked ? (
              <div className="empty">This room is locked for the current membership.</div>
            ) : messages.length ? (
              messages.map((message) => (
                <article key={message.id} className="chat-msg">
                  <header>
                    <strong>{message.userName}</strong>
                    <time>{formatKsaDateTime(message.createdAt)}</time>
                  </header>
                  <p>{message.body}</p>
                  {session && session.id !== message.userId ? (
                    <div className="chat-msg-actions">
                      <button type="button" onClick={() => report(message)}>
                        Report
                      </button>
                      <button type="button" onClick={() => block(message)}>
                        Block
                      </button>
                    </div>
                  ) : null}
                </article>
              ))
            ) : (
              <div className="empty">No messages in this room yet.</div>
            )}
          </div>
          {session && !locked ? (
            <div className="chat-compose">
              <input
                value={text}
                onChange={(event) => setText(event.target.value)}
                maxLength={500}
                placeholder={`Message ${roomId}`}
                onKeyDown={(event) => {
                  if (event.key === "Enter") send();
                }}
              />
              <button className="btn primary" type="button" disabled={busy} onClick={() => send()}>
                Send
              </button>
            </div>
          ) : locked ? (
            <p className="muted">Upgrade on the Membership tab to open this room. Messages from other rooms are hidden here.</p>
          ) : (
            <p className="muted">Sign in to join the conversation. Coin rooms need Premium. LONG/SHORT rooms need VIP.</p>
          )}
        </div>
      </div>
    </section>
  );
}
