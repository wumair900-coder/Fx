"use client";

import { useCallback, useEffect, useState } from "react";
import type { SessionUser } from "./AuthControls";
import type { Announcement, ChatReport, StoryItem } from "@/lib/community-types";
import { formatKsaDateTime } from "@/lib/ksaTime";

type AdminUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  subscriptionTier: string;
  subscriptionExpiresAt: string | null;
  banned: boolean;
  mutedUntil: string | null;
};

type AdminSignal = {
  id: string;
  symbol: string;
  direction: string;
  timeframe: string;
  status: string;
  entry: number;
  createdAt: string | null;
};

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export default function AdminPanel({ session }: { session: SessionUser | null }) {
  const [error, setError] = useState<string | null>(null);
  const [analytics, setAnalytics] = useState<Record<string, number> | null>(null);
  const [health, setHealth] = useState<{
    database: { ok: boolean; error: string | null; provider: string };
    mexc: { ok: boolean; error: string | null; source: string | null; btcPrice: number | null };
  } | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [signals, setSignals] = useState<AdminSignal[]>([]);
  const [stories, setStories] = useState<StoryItem[]>([]);
  const [messages, setMessages] = useState<Array<{ id: string; roomId: string; userName: string; body: string; deleted: boolean }>>([]);
  const [reports, setReports] = useState<ChatReport[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [notify, setNotify] = useState({ signals: true, chat: true, stories: true, announcements: true });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");

  const allowed = session?.role === "owner" || session?.role === "admin";

  const load = useCallback(async () => {
    const [overview, userRes, signalRes, storyRes, chatRes, reportRes, annRes, noteRes] = await Promise.all([
      fetch("/api/admin/overview", { cache: "no-store" }),
      fetch("/api/admin/users", { cache: "no-store" }),
      fetch("/api/admin/signals", { cache: "no-store" }),
      fetch("/api/admin/stories", { cache: "no-store" }),
      fetch("/api/admin/chat", { cache: "no-store" }),
      fetch("/api/admin/reports", { cache: "no-store" }),
      fetch("/api/admin/announcements", { cache: "no-store" }),
      fetch("/api/admin/notifications", { cache: "no-store" }),
    ]);
    if (overview.status === 403 || overview.status === 401) throw new Error("Admin access required");
    const overviewJson = await readJson<{ analytics?: Record<string, number>; health?: typeof health; error?: string }>(overview);
    if (!overview.ok) throw new Error(overviewJson.error || "Could not load admin overview");
    setAnalytics(overviewJson.analytics || null);
    setHealth(overviewJson.health || null);
    setUsers(((await readJson<{ users?: AdminUser[] }>(userRes)).users || []) as AdminUser[]);
    setSignals(((await readJson<{ signals?: AdminSignal[] }>(signalRes)).signals || []) as AdminSignal[]);
    setStories(((await readJson<{ stories?: StoryItem[] }>(storyRes)).stories || []) as StoryItem[]);
    setMessages(((await readJson<{ messages?: typeof messages }>(chatRes)).messages || []) as typeof messages);
    setReports(((await readJson<{ reports?: ChatReport[] }>(reportRes)).reports || []) as ChatReport[]);
    setAnnouncements(((await readJson<{ announcements?: Announcement[] }>(annRes)).announcements || []) as Announcement[]);
    const noteJson = await readJson<{ settings?: typeof notify }>(noteRes);
    if (noteJson.settings) setNotify(noteJson.settings);
  }, []);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    Promise.all([
      fetch("/api/admin/overview", { cache: "no-store" }),
      fetch("/api/admin/users", { cache: "no-store" }),
      fetch("/api/admin/signals", { cache: "no-store" }),
      fetch("/api/admin/stories", { cache: "no-store" }),
      fetch("/api/admin/chat", { cache: "no-store" }),
      fetch("/api/admin/reports", { cache: "no-store" }),
      fetch("/api/admin/announcements", { cache: "no-store" }),
      fetch("/api/admin/notifications", { cache: "no-store" }),
    ])
      .then(async ([overview, userRes, signalRes, storyRes, chatRes, reportRes, annRes, noteRes]) => {
        if (cancelled) return;
        if (overview.status === 403 || overview.status === 401) throw new Error("Admin access required");
        const overviewJson = await readJson<{ analytics?: Record<string, number>; health?: typeof health; error?: string }>(overview);
        if (!overview.ok) throw new Error(overviewJson.error || "Could not load admin overview");
        setAnalytics(overviewJson.analytics || null);
        setHealth(overviewJson.health || null);
        setUsers(((await readJson<{ users?: AdminUser[] }>(userRes)).users || []) as AdminUser[]);
        setSignals(((await readJson<{ signals?: AdminSignal[] }>(signalRes)).signals || []) as AdminSignal[]);
        setStories(((await readJson<{ stories?: StoryItem[] }>(storyRes)).stories || []) as StoryItem[]);
        setMessages(((await readJson<{ messages?: typeof messages }>(chatRes)).messages || []) as typeof messages);
        setReports(((await readJson<{ reports?: ChatReport[] }>(reportRes)).reports || []) as ChatReport[]);
        setAnnouncements(((await readJson<{ announcements?: Announcement[] }>(annRes)).announcements || []) as Announcement[]);
        const noteJson = await readJson<{ settings?: typeof notify }>(noteRes);
        if (noteJson.settings) setNotify(noteJson.settings);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load admin panel");
      });
    return () => {
      cancelled = true;
    };
  }, [allowed]);

  async function patch(url: string, payload: unknown, method = "PATCH") {
    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await readJson<{ error?: string }>(res);
    if (!res.ok) throw new Error(json.error || "Admin action failed");
    await load();
  }

  if (!session) return <div className="empty">Sign in as the owner or an admin to open this panel.</div>;
  if (!allowed) return <div className="error-banner">Admin access required.</div>;

  return (
    <section className="phase3-panel admin-panel">
      <div className="section-head">
        <div>
          <h2>Admin Panel</h2>
          <p>Owner and admin controls for users, signals, stories, chat, memberships, health, and announcements.</p>
        </div>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}

      <div className="admin-stats">
        {analytics
          ? Object.entries(analytics).map(([key, value]) => (
              <div className="stat" key={key}>
                <span>{key}</span>
                <strong className="num">{value}</strong>
              </div>
            ))
          : null}
      </div>

      {health ? (
        <div className="health-grid">
          <div className={`health-card ${health.database.ok ? "ok" : "bad"}`}>
            <strong>Neon / database</strong>
            <p>{health.database.ok ? `Connected (${health.database.provider})` : health.database.error}</p>
          </div>
          <div className={`health-card ${health.mexc.ok ? "ok" : "bad"}`}>
            <strong>Live MEXC API</strong>
            <p>
              {health.mexc.ok
                ? `BTC_USDT ${health.mexc.btcPrice} · ${health.mexc.source}`
                : health.mexc.error || "MEXC unavailable"}
            </p>
          </div>
        </div>
      ) : null}

      <h3>Users, roles, bans, and tiers</h3>
      <div className="admin-list">
        {users.map((user) => (
          <article key={user.id} className="admin-row">
            <div>
              <strong>{user.name}</strong>
              <p className="muted">
                {user.email} · {user.role} · stored tier {user.subscriptionTier}
                {user.banned ? " · banned" : ""}
              </p>
            </div>
            <div className="admin-actions">
              {session.role === "owner" && user.role !== "owner" ? (
                <button className="btn" type="button" onClick={() => patch("/api/admin/users", { userId: user.id, role: user.role === "admin" ? "viewer" : "admin" }).catch((err) => setError(err.message))}>
                  {user.role === "admin" ? "Make viewer" : "Make admin"}
                </button>
              ) : null}
              {user.role !== "owner" ? (
                <button className="btn" type="button" onClick={() => patch("/api/admin/users", { userId: user.id, banned: !user.banned }).catch((err) => setError(err.message))}>
                  {user.banned ? "Unban" : "Ban"}
                </button>
              ) : null}
              <button className="btn" type="button" onClick={() => patch("/api/admin/users", { userId: user.id, muteMinutes: 60 }).catch((err) => setError(err.message))}>
                Mute 1h
              </button>
              <button className="btn" type="button" onClick={() => patch("/api/admin/subscriptions", { userId: user.id, tier: "premium", days: 30 }, "POST").catch((err) => setError(err.message))}>
                Premium 30d
              </button>
              <button className="btn" type="button" onClick={() => patch("/api/admin/subscriptions", { userId: user.id, tier: "vip", days: 30 }, "POST").catch((err) => setError(err.message))}>
                VIP 30d
              </button>
            </div>
          </article>
        ))}
      </div>

      <h3>Signals</h3>
      <div className="admin-list">
        {signals.slice(0, 30).map((signal) => (
          <article key={signal.id} className="admin-row">
            <div>
              <strong>
                {signal.symbol} {signal.direction} {signal.timeframe}
              </strong>
              <p className="muted">
                {signal.status} · entry {signal.entry} · {signal.createdAt ? formatKsaDateTime(signal.createdAt) : ""}
              </p>
            </div>
            {signal.status !== "CANCELLED" ? (
              <button className="btn" type="button" onClick={() => patch("/api/admin/signals", { signalId: signal.id, action: "cancel" }).catch((err) => setError(err.message))}>
                Mark CANCELLED
              </button>
            ) : (
              <span className="muted">History kept</span>
            )}
          </article>
        ))}
      </div>

      <h3>Story moderation</h3>
      <div className="admin-list">
        {stories.map((story) => (
          <article key={story.id} className="admin-row">
            <div>
              <strong>
                {story.userName} · {story.kind}
              </strong>
              <p className="muted">
                {story.status} · {story.body || "Media story"}
              </p>
            </div>
            <div className="admin-actions">
              <button className="btn" type="button" onClick={() => patch("/api/admin/stories", { storyId: story.id, action: "approve" }).catch((err) => setError(err.message))}>
                Approve
              </button>
              <button className="btn" type="button" onClick={() => patch("/api/admin/stories", { storyId: story.id, action: "remove" }).catch((err) => setError(err.message))}>
                Remove
              </button>
            </div>
          </article>
        ))}
      </div>

      <h3>Chat moderation and reports</h3>
      <div className="admin-list">
        {reports.map((report) => (
          <article key={report.id} className="admin-row">
            <div>
              <strong>{report.status}</strong>
              <p className="muted">
                {report.reporterName} reported {report.reportedUserName || "a user"}: {report.reason}
              </p>
            </div>
            <div className="admin-actions">
              <button className="btn" type="button" onClick={() => patch("/api/admin/reports", { reportId: report.id, status: "resolved" }).catch((err) => setError(err.message))}>
                Resolve
              </button>
              <button className="btn" type="button" onClick={() => patch("/api/admin/reports", { reportId: report.id, status: "dismissed" }).catch((err) => setError(err.message))}>
                Dismiss
              </button>
            </div>
          </article>
        ))}
        {messages.slice(0, 20).map((message) => (
          <article key={message.id} className="admin-row">
            <div>
              <strong>
                {message.roomId} · {message.userName}
              </strong>
              <p className="muted">{message.deleted ? "Deleted" : message.body}</p>
            </div>
            {!message.deleted ? (
              <button className="btn" type="button" onClick={() => patch("/api/admin/chat", { messageId: message.id }, "DELETE").catch((err) => setError(err.message))}>
                Delete
              </button>
            ) : null}
          </article>
        ))}
      </div>

      <h3>Announcements</h3>
      <div className="story-compose">
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Title" />
        <textarea value={body} onChange={(event) => setBody(event.target.value)} placeholder="Announcement" rows={3} />
        <button
          className="btn primary"
          type="button"
          onClick={() =>
            patch("/api/admin/announcements", { title, body }, "POST")
              .then(() => {
                setTitle("");
                setBody("");
              })
              .catch((err) => setError(err.message))
          }
        >
          Publish announcement
        </button>
      </div>
      <div className="admin-list">
        {announcements.map((item) => (
          <article key={item.id} className="admin-row">
            <div>
              <strong>{item.title}</strong>
              <p className="muted">{item.body}</p>
            </div>
            <button className="btn" type="button" onClick={() => patch("/api/admin/announcements", { id: item.id, active: !item.active }).catch((err) => setError(err.message))}>
              {item.active ? "Hide" : "Show"}
            </button>
          </article>
        ))}
      </div>

      <h3>Notification settings</h3>
      <div className="notify-grid">
        {(
          [
            ["signals", "Signal alerts"],
            ["chat", "Chat alerts"],
            ["stories", "Story alerts"],
            ["announcements", "In-app announcements"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            <input
              type="checkbox"
              checked={notify[key]}
              onChange={(event) => {
                const next = { ...notify, [key]: event.target.checked };
                setNotify(next);
                patch("/api/admin/notifications", next).catch((err) => setError(err.message));
              }}
            />
            {label}
          </label>
        ))}
      </div>
    </section>
  );
}
