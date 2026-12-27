"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: "owner" | "admin" | "viewer";
  subscriptionTier?: "free" | "premium" | "vip";
};

export default function AuthControls({
  user,
  onUser,
}: {
  user: SessionUser | null;
  onUser: (user: SessionUser | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(mode === "login" ? "/api/auth/login" : "/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password, name }),
      });
      const json = (await res.json()) as { error?: string; user?: SessionUser };
      if (!res.ok || !json.user) throw new Error(json.error || "Could not sign in");
      onUser(json.user);
      setOpen(false);
      setPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign in");
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setBusy(true);
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(json.error || "Could not sign out");
      onUser(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not sign out");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-controls">
      {user ? (
        <>
          <span className="pill auth-name">
            {user.name}
            {user.role === "owner" ? <b className="owner-badge">Owner</b> : null}
            {user.role === "admin" ? <b className="owner-badge">Admin</b> : null}
          </span>
          <button className="btn" type="button" onClick={() => signOut()} disabled={busy}>
            Sign out
          </button>
        </>
      ) : (
        <button className="btn" type="button" onClick={() => setOpen(true)}>
          Sign in
        </button>
      )}
      {open
        ? createPortal(
            <div className="install-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title" onClick={() => setOpen(false)}>
              <div className="install-card share-card" onClick={(event) => event.stopPropagation()}>
                <h2 id="auth-title">{mode === "login" ? "Sign in" : "Create account"}</h2>
                <p>Signals stay public. Sign in to post stories, join chat, and manage membership.</p>
                {mode === "signup" ? (
                  <label className="share-field">
                    <span>Name</span>
                    <input value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" />
                  </label>
                ) : null}
                <label className="share-field">
                  <span>Email</span>
                  <input value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" />
                </label>
                <label className="share-field">
                  <span>Password</span>
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                  />
                </label>
                {error ? <div className="error-banner">{error}</div> : null}
                <div className="share-actions">
                  <button className="btn primary" type="button" onClick={() => submit()} disabled={busy}>
                    {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
                  </button>
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      setMode(mode === "login" ? "signup" : "login");
                      setError(null);
                    }}
                  >
                    {mode === "login" ? "Create account" : "Have an account? Sign in"}
                  </button>
                  <button className="btn" type="button" onClick={() => setOpen(false)}>
                    Close
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
