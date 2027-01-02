"use client";

import { useEffect, useState } from "react";
import type { SessionUser } from "./AuthControls";
import { formatKsaDateTime } from "@/lib/ksaTime";

type Plan = { id: "free" | "premium" | "vip"; name: string; priceLabel: string; benefits: string[] };
type Membership = {
  currentTier: string;
  accessTier?: string;
  storedTier: string;
  expiresAt: string | null;
  expired: boolean;
  plans: Plan[];
  payment: { configured: boolean; awaitingKeys: boolean; sandbox?: boolean; message: string };
};

export default function MembershipPanel({ session }: { session: SessionUser | null }) {
  const [membership, setMembership] = useState<Membership | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/subscriptions", { cache: "no-store" })
      .then((res) => res.json() as Promise<{ membership?: Membership; error?: string }>)
      .then((json) => {
        if (cancelled) return;
        if (!json.membership) throw new Error(json.error || "Could not load membership");
        setMembership(json.membership);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load membership");
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  async function upgrade(tier: "premium" | "vip") {
    setNotice(null);
    setError(null);
    const res = await fetch("/api/subscriptions/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier }),
    });
    const json = (await res.json()) as {
      error?: string;
      charged?: boolean;
      sandbox?: boolean;
      orderId?: string;
      checkoutUrl?: string;
      payment?: { message?: string };
    };
    if (!res.ok) {
      setError(json.error || json.payment?.message || "Checkout is not available");
      return;
    }
    if (json.checkoutUrl) {
      window.location.assign(json.checkoutUrl);
      return;
    }
    if (json.sandbox && json.orderId) {
      const confirm = await fetch("/api/payments/sandbox/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: json.orderId }),
      });
      const confirmed = (await confirm.json()) as { error?: string; expiresAt?: string };
      if (!confirm.ok) throw new Error(confirmed.error || "Sandbox payment failed");
      setNotice("Sandbox payment confirmed. USDT was credited to the owner wallet and the subscription is active.");
      const refreshed = await fetch("/api/subscriptions", { cache: "no-store" });
      const membershipJson = (await refreshed.json()) as { membership?: Membership; error?: string };
      if (membershipJson.membership) setMembership(membershipJson.membership);
      return;
    }
    setNotice("Checkout started. The subscription activates only after the payment is confirmed.");
  }

  return (
    <section className="phase3-panel">
      <div className="section-head">
        <div>
          <h2>Membership</h2>
          <p>Signals are a paid subscription. Pay in USDT. Access stops when the subscription expires.</p>
        </div>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
      {membership ? (
        <>
          <div className="member-status">
            <div className="stat">
              <span>Current tier</span>
              <strong>{membership.currentTier.toUpperCase()}</strong>
            </div>
            <div className="stat">
              <span>Expires</span>
              <strong>{membership.expiresAt ? formatKsaDateTime(membership.expiresAt) : "No paid expiry"}</strong>
            </div>
            <div className="stat">
              <span>Signed in</span>
              <strong>{session ? session.name : "Guest"}</strong>
            </div>
          </div>
          {membership.expired ? <p className="muted">Your paid tier expired. New signals stay hidden until you renew.</p> : null}
          {membership.accessTier && membership.accessTier !== membership.storedTier ? (
            <p className="muted">Signal access: {membership.accessTier.toUpperCase()} because this account is an owner or admin.</p>
          ) : null}
          <div className="plan-grid">
            {membership.plans.map((plan) => (
              <article key={plan.id} className={`plan-card ${membership.storedTier === plan.id ? "active" : ""}`}>
                <h3>{plan.name}</h3>
                <p className="plan-price">{plan.priceLabel}</p>
                <ul>
                  {plan.benefits.map((benefit) => (
                    <li key={benefit}>{benefit}</li>
                  ))}
                </ul>
                {plan.id !== "free" ? (
                  <button
                    className="btn primary"
                    type="button"
                    disabled={!session || !membership.payment.configured}
                    onClick={() => upgrade(plan.id as "premium" | "vip").catch((err) => setError(err.message))}
                  >
                    Pay {plan.name} in USDT
                  </button>
                ) : null}
              </article>
            ))}
          </div>
          <div className="payment-scaffold">
            <strong>USDT payments</strong>
            <p>{membership.payment.message}</p>
            {notice ? <p className="muted">{notice}</p> : null}
            <p className="muted">A subscription is activated only after a confirmed payment. Checkout never marks a payment paid by itself.</p>
          </div>
        </>
      ) : (
        <div className="loading">Loading membership…</div>
      )}
    </section>
  );
}
