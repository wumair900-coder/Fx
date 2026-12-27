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
  payment: { configured: boolean; awaitingKeys: boolean; message: string };
};

export default function MembershipPanel({ session }: { session: SessionUser | null }) {
  const [membership, setMembership] = useState<Membership | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/subscriptions", { cache: "no-store" })
      .then((res) => res.json() as Promise<{ membership?: Membership; error?: string }>)
      .then((json) => {
        if (!json.membership) throw new Error(json.error || "Could not load membership");
        setMembership(json.membership);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load membership"));
  }, [session]);

  async function upgrade(tier: "premium" | "vip") {
    setNotice(null);
    setError(null);
    const res = await fetch("/api/subscriptions/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tier }),
    });
    const json = (await res.json()) as { error?: string; charged?: boolean; payment?: { message?: string } };
    setNotice(json.charged ? "Unexpected charge flag; payment was not confirmed." : "Checkout did not charge a card.");
    if (json.charged) setError("Unexpected charge flag; payment was not confirmed.");
  }

  return (
    <section className="phase3-panel">
      <div className="section-head">
        <div>
          <h2>Membership</h2>
          <p>Free, Premium, and VIP tiers are stored in the database with expiry tracking.</p>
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
          {membership.expired ? <p className="muted">Your paid tier expired and access returned to Free.</p> : null}
          {membership.accessTier && membership.accessTier !== membership.storedTier ? (
            <p className="muted">Community access: {membership.accessTier.toUpperCase()} because this account is an owner or admin.</p>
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
                  <button className="btn primary" type="button" disabled={!session} onClick={() => upgrade(plan.id as "premium" | "vip")}>
                    Upgrade to {plan.name}
                  </button>
                ) : null}
              </article>
            ))}
          </div>
          <div className="payment-scaffold">
            <strong>Payment integration</strong>
            <p>{membership.payment.message}</p>
            {notice ? <p className="muted">{notice}</p> : null}
            <p className="muted">Admins can assign or extend Premium and VIP immediately from the Admin panel. Checkout never marks a payment as paid by itself.</p>
          </div>
        </>
      ) : (
        <div className="loading">Loading membership…</div>
      )}
    </section>
  );
}
