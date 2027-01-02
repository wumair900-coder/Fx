import { randomBytes } from "node:crypto";
import type { AuthUser } from "./auth";
import { effectiveTier, normalizeTier } from "./access";
import { sql } from "./db";
import { paymentPublicStatus, planPriceUsdt, startCheckout as startPaidCheckout, subscriptionDays } from "./payments";

export const MEMBERSHIP_PLANS = [
  {
    id: "free" as const,
    name: "Free",
    priceLabel: "No signals",
    benefits: [
      "Market scanner, charts, and public analytics",
      "View approved community stories",
      "Post text stories after sign-in",
      "GENERAL live chat",
    ],
  },
  {
    id: "premium" as const,
    name: "Premium",
    priceLabel: "Paid in USDT",
    benefits: [
      "Daily trading signals while the subscription is active",
      "TP1 / TP2 / TP3 / SL result history",
      "Image and short video stories",
      "Coin discussion rooms such as BTC_USDT, ETH_USDT, and SOL_USDT",
    ],
  },
  {
    id: "vip" as const,
    name: "VIP",
    priceLabel: "Paid in USDT",
    benefits: [
      "Everything in Premium",
      "LONG and SHORT signal discussion rooms",
      "VIP membership badge",
      "Priority access to gated community features",
    ],
  },
];

export function paymentScaffoldStatus() {
  return paymentPublicStatus();
}

export async function getMembership(user: AuthUser | null) {
  const tier = effectiveTier(user);
  const payment = paymentPublicStatus();
  return {
    signedIn: Boolean(user),
    currentTier: user ? normalizeTier(user.subscriptionTier) : "free",
    accessTier: tier,
    storedTier: user ? normalizeTier(user.subscriptionTier) : "free",
    expiresAt: user?.subscriptionExpiresAt ?? null,
    expired:
      Boolean(user?.subscriptionExpiresAt) &&
      normalizeTier(user?.subscriptionTier) !== "free" &&
      new Date(user!.subscriptionExpiresAt as string).getTime() <= Date.now(),
    canReceiveSignals: Boolean(user && (user.role === "owner" || user.role === "admin" || tier === "premium" || tier === "vip")),
    plans: MEMBERSHIP_PLANS.map((plan) => ({
      ...plan,
      priceLabel:
        plan.id === "free"
          ? "Free"
          : `${planPriceUsdt(plan.id)} USDT / ${subscriptionDays()} days`,
      priceUsdt: plan.id === "free" ? 0 : planPriceUsdt(plan.id),
    })),
    payment,
  };
}

export async function startCheckout(user: AuthUser, tierInput: string) {
  return startPaidCheckout(user, tierInput);
}

export async function assignSubscription(input: {
  userId: string;
  tier: string;
  days?: number;
  actorId: string;
}) {
  const tier = normalizeTier(input.tier);
  const existing = await sql<{ id: string }>(`select id from users where id = $1 limit 1`, [input.userId]);
  if (!existing[0]) throw new Error("User not found");
  const days = Number.isFinite(input.days) ? Math.max(1, Math.min(3650, Number(input.days))) : 30;
  const expiresAt = tier === "free" ? null : new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  await sql(`update users set subscription_tier = $2, subscription_expires_at = $3 where id = $1`, [
    input.userId,
    tier,
    expiresAt,
  ]);
  await sql(
    `insert into subscription_events (id, user_id, tier, action, expires_at, actor_id, note)
     values ($1,$2,$3,'admin_assign',$4,$5,$6)`,
    [
      `sub_${randomBytes(8).toString("hex")}`,
      input.userId,
      tier,
      expiresAt,
      input.actorId,
      tier === "free" ? "Admin reset to Free" : `Admin assigned ${tier} for ${days} days`,
    ],
  );
  return { userId: input.userId, tier, expiresAt };
}

export async function expireSubscriptions() {
  await sql(
    `update users
     set subscription_tier = 'free', subscription_expires_at = null
     where subscription_tier <> 'free'
       and subscription_expires_at is not null
       and subscription_expires_at <= now()`,
  );
}
