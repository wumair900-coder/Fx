"use client";

import { useEffect, useRef, useState } from "react";
import type { SessionUser } from "./AuthControls";
import { formatTime } from "@/lib/format";

type NotificationPrefs = {
  newLong: boolean;
  newShort: boolean;
  tpHit: boolean;
  slHit: boolean;
  whale: boolean;
  highVolume: boolean;
  breakout: boolean;
  funding: boolean;
  browserPush: boolean;
};

type AppAlert = {
  id: string;
  kind: string;
  title: string;
  detail: string;
  symbol: string | null;
  createdAt: string;
};

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(res.ok ? "Unexpected server response" : `Request failed (${res.status})`);
  }
}

const PREF_FIELDS: Array<[keyof NotificationPrefs, string]> = [
  ["newLong", "New LONG"],
  ["newShort", "New SHORT"],
  ["tpHit", "TP hit"],
  ["slHit", "SL hit"],
  ["whale", "Whale activity"],
  ["highVolume", "High-volume coin"],
  ["breakout", "Breakout"],
  ["funding", "Funding rate alerts"],
];

export default function AlertsView({ session }: { session: SessionUser | null }) {
  const [prefs, setPrefs] = useState<NotificationPrefs | null>(null);
  const [alerts, setAlerts] = useState<AppAlert[]>([]);
  const [permission, setPermission] = useState<string>(() =>
    typeof Notification === "undefined" ? "unsupported" : Notification.permission,
  );
  const [telegram, setTelegram] = useState<{ configured: boolean; chatId: string | null; enabled: boolean; tokenHint: string | null } | null>(null);
  const [botToken, setBotToken] = useState("");
  const [chatId, setChatId] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const seen = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const pull = () =>
      fetch("/api/alerts", { cache: "no-store" })
        .then((res) => readJson<{ error?: string; prefs?: NotificationPrefs; alerts?: AppAlert[] }>(res).then((json) => ({ res, json })))
        .then(({ res, json }) => {
          if (cancelled) return;
          if (!res.ok || !json.prefs) throw new Error(json.error || "Could not load alerts");
          setPrefs(json.prefs);
          setAlerts(json.alerts || []);
          if (json.prefs.browserPush && typeof Notification !== "undefined" && Notification.permission === "granted") {
            for (const alert of json.alerts || []) {
              if (seen.current.has(alert.id)) continue;
              seen.current.add(alert.id);
              if (seen.current.size > 1) new Notification(alert.title, { body: alert.detail });
            }
          } else {
            for (const alert of json.alerts || []) seen.current.add(alert.id);
          }
        });
    pull().catch((err) => {
      if (!cancelled) setError(err instanceof Error ? err.message : "Could not load alerts");
    });
    const timer = window.setInterval(() => {
      pull().catch(() => undefined);
    }, 20000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (session?.role !== "owner") return;
    let cancelled = false;
    fetch("/api/telegram", { cache: "no-store" })
      .then((res) => readJson<{ error?: string; settings?: { configured: boolean; chatId: string | null; enabled: boolean; tokenHint: string | null } }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (cancelled) return;
        if (!res.ok || !json.settings) throw new Error(json.error || "Could not load Telegram settings");
        setTelegram(json.settings);
        setChatId(json.settings.chatId || "");
        setEnabled(json.settings.enabled);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load Telegram settings");
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  async function savePrefs(next: NotificationPrefs) {
    const res = await fetch("/api/alerts", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(next),
    });
    const json = await readJson<{ error?: string; prefs?: NotificationPrefs }>(res);
    if (!res.ok || !json.prefs) throw new Error(json.error || "Could not save preferences");
    setPrefs(json.prefs);
  }

  async function togglePush() {
    if (!prefs) return;
    if (typeof Notification === "undefined") {
      setError("This browser does not support notifications.");
      return;
    }
    const result = await Notification.requestPermission();
    setPermission(result);
    if (result !== "granted") {
      setError("Browser notification permission was not granted.");
      await savePrefs({ ...prefs, browserPush: false });
      return;
    }
    await savePrefs({ ...prefs, browserPush: true });
    setNotice("Browser notifications are on.");
  }

  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Alert & Notification Center</h2>
          <p>Preferences persist in the database. Live alerts come from saved signals and real MEXC market events.</p>
        </div>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
      {notice ? <p className="backtest-note">{notice}</p> : null}

      <div className="card risk-card">
        <h3>Notification preferences</h3>
        <div className="pref-grid">
          {PREF_FIELDS.map(([key, label]) => (
            <label key={key} className="pref-toggle">
              <input
                type="checkbox"
                checked={Boolean(prefs?.[key])}
                onChange={(event) => {
                  if (!prefs) return;
                  savePrefs({ ...prefs, [key]: event.target.checked }).catch((err) =>
                    setError(err instanceof Error ? err.message : "Could not save preferences"),
                  );
                }}
              />
              {label}
            </label>
          ))}
        </div>
        <div className="controls" style={{ marginTop: 12 }}>
          <button className="btn" type="button" onClick={() => togglePush().catch((err) => setError(err instanceof Error ? err.message : "Could not enable notifications"))}>
            {prefs?.browserPush ? "Browser push ON" : "Enable browser push"}
          </button>
          <span className="muted">Permission: {permission}</span>
        </div>
      </div>

      {session?.role === "owner" ? (
        <div className="card risk-card">
          <h3>Telegram bot (owner only)</h3>
          <p className="muted">The bot token is stored encrypted on the server and is never returned to the browser.</p>
          <div className="calc-grid">
            <label>
              Bot token
              <input
                type="password"
                value={botToken}
                onChange={(event) => setBotToken(event.target.value)}
                placeholder={telegram?.configured ? "Saved · enter a new token to replace" : "Paste bot token"}
                autoComplete="off"
              />
            </label>
            <label>
              Chat ID
              <input value={chatId} onChange={(event) => setChatId(event.target.value)} placeholder="123456789" />
            </label>
            <label className="pref-toggle">
              <input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
              Send Telegram alerts
            </label>
          </div>
          <div className="controls">
            <button
              className="btn primary"
              type="button"
              onClick={() => {
                fetch("/api/telegram", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ botToken, chatId, enabled }),
                })
                  .then(async (res) => {
                    const json = await readJson<{ error?: string; settings?: typeof telegram }>(res);
                    if (!res.ok || !json.settings) throw new Error(json.error || "Could not save Telegram settings");
                    if (JSON.stringify(json).includes(botToken) && botToken) throw new Error("Telegram token leaked in the response");
                    setTelegram(json.settings);
                    setBotToken("");
                    setNotice("Telegram settings saved.");
                    setError(null);
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : "Could not save Telegram settings"));
              }}
            >
              Save Telegram settings
            </button>
            <button
              className="btn"
              type="button"
              onClick={() => {
                fetch("/api/telegram", { method: "POST" })
                  .then(async (res) => {
                    const json = await readJson<{ error?: string; sent?: boolean }>(res);
                    if (!res.ok) throw new Error(json.error || "Telegram test failed");
                    setNotice("Telegram test message sent.");
                    setError(null);
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : "Telegram test failed"));
              }}
            >
              Send test message
            </button>
          </div>
          <p className="muted">{telegram?.configured ? "A bot token is saved on the server." : "No bot token saved yet."}</p>
        </div>
      ) : null}

      <div className="card risk-card">
        <h3>Live in-app alerts</h3>
        <div className="journal-list">
          {alerts.map((alert) => (
            <div key={alert.id} className="intel-alert">
              <strong>{alert.title}</strong>
              <p>{alert.detail}</p>
              <span className="muted">{formatTime(alert.createdAt)}</span>
            </div>
          ))}
          {!alerts.length ? <p className="muted">No persisted alerts yet. New signals, TP/SL hits, and enabled market events will appear here.</p> : null}
        </div>
      </div>
    </>
  );
}
