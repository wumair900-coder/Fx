import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthUser } from "./auth";
import { normalizeTier } from "./access";
import { sql } from "./db";
import type { SubscriptionTier } from "./community-types";

export type PaymentMode = "nowpayments" | "sandbox" | "unconfigured";

function env(name: string) {
  return process.env[name]?.trim() ?? "";
}

function envNumber(name: string, fallback: number) {
  const value = Number(env(name));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function subscriptionDays() {
  return Math.max(1, Math.min(3650, Math.round(envNumber("SUBSCRIPTION_DAYS", 30))));
}

export function planPriceUsdt(tier: SubscriptionTier) {
  if (tier === "vip") return envNumber("SUBSCRIPTION_VIP_USDT", 79);
  if (tier === "premium") return envNumber("SUBSCRIPTION_PREMIUM_USDT", 29);
  return 0;
}

export function paymentMode(): PaymentMode {
  if (env("PAYMENT_SANDBOX") === "1") return "sandbox";
  if (env("NOWPAYMENTS_API_KEY") && env("NOWPAYMENTS_IPN_SECRET")) return "nowpayments";
  return "unconfigured";
}

export function paymentPublicStatus() {
  const mode = paymentMode();
  if (mode === "sandbox") {
    return {
      configured: true,
      sandbox: true,
      awaitingKeys: false,
      provider: "sandbox",
      message: "Sandbox payments are enabled. Confirming a sandbox checkout credits the in-app USDT wallet and activates the subscription. No real funds move.",
    };
  }
  if (mode === "nowpayments") {
    return {
      configured: true,
      sandbox: false,
      awaitingKeys: false,
      provider: "nowpayments",
      message: "Pay in USDT through NOWPayments. The subscription activates only after the payment webhook is confirmed.",
    };
  }
  return {
    configured: false,
    sandbox: false,
    awaitingKeys: true,
    provider: null,
    message: "Payments are not configured. Add NOWPayments keys in Vercel, or set PAYMENT_SANDBOX=1 for test checkout. No charge was made.",
  };
}

export function appBaseUrl() {
  const explicit = env("APP_URL");
  if (explicit) return explicit.replace(/\/$/, "");
  if (env("VERCEL_URL")) return `https://${env("VERCEL_URL").replace(/\/$/, "")}`;
  return "http://localhost:3000";
}

function nowPaymentsBase() {
  return env("NOWPAYMENTS_SANDBOX") === "1" ? "https://api-sandbox.nowpayments.io/v1" : "https://api.nowpayments.io/v1";
}

function sortObject(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortObject);
  if (value && typeof value === "object") {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .reduce<Record<string, unknown>>((acc, key) => {
        acc[key] = sortObject((value as Record<string, unknown>)[key]);
        return acc;
      }, {});
  }
  return value;
}

export function signNowPaymentsPayload(payload: unknown, secret: string) {
  return createHmac("sha512", secret).update(JSON.stringify(sortObject(payload))).digest("hex");
}

export function verifyNowPaymentsSignature(payload: unknown, signature: string | null, secret: string) {
  if (!signature || !secret) return false;
  const expected = signNowPaymentsPayload(payload, secret);
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signSandboxPayload(payload: unknown) {
  const secret = env("SANDBOX_PAYMENT_SECRET") || env("SESSION_SECRET") || "sandbox-dev-only";
  return signNowPaymentsPayload(payload, secret);
}

export function verifySandboxSignature(payload: unknown, signature: string | null) {
  const secret = env("SANDBOX_PAYMENT_SECRET") || env("SESSION_SECRET") || "sandbox-dev-only";
  return verifyNowPaymentsSignature(payload, signature, secret);
}

type OrderRow = {
  id: string;
  user_id: string;
  tier: string;
  amount_usdt: number;
  days: number;
  status: string;
  provider: string;
  provider_invoice_id: string | null;
  provider_payment_id: string | null;
  checkout_url: string | null;
  credited_at: string | Date | null;
};

async function insertOrder(input: {
  userId: string;
  tier: SubscriptionTier;
  amount: number;
  days: number;
  provider: string;
  invoiceId?: string | null;
  checkoutUrl?: string | null;
}) {
  const id = `pay_${randomBytes(8).toString("hex")}`;
  await sql(
    `insert into payment_orders (
      id, user_id, tier, amount_usdt, days, status, provider, provider_invoice_id, checkout_url
    ) values ($1,$2,$3,$4,$5,'pending',$6,$7,$8)`,
    [id, input.userId, input.tier, input.amount, input.days, input.provider, input.invoiceId ?? null, input.checkoutUrl ?? null],
  );
  return id;
}

export async function startCheckout(user: AuthUser, tierInput: string) {
  const tier = normalizeTier(tierInput);
  if (tier === "free") throw new Error("Choose Premium or VIP to subscribe");
  const amount = planPriceUsdt(tier);
  const days = subscriptionDays();
  const mode = paymentMode();
  const status = paymentPublicStatus();

  if (mode === "unconfigured") {
    await sql(
      `insert into subscription_events (id, user_id, tier, action, actor_id, note)
       values ($1,$2,$3,'checkout_attempt',$2,$4)`,
      [`sub_${randomBytes(8).toString("hex")}`, user.id, tier, status.message],
    );
    return { ok: false, charged: false, tier, payment: status, error: status.message };
  }

  if (mode === "sandbox") {
    const orderId = await insertOrder({ userId: user.id, tier, amount, days, provider: "sandbox" });
    return {
      ok: true,
      charged: false,
      sandbox: true,
      orderId,
      tier,
      amountUsdt: amount,
      days,
      payment: status,
      confirmPath: "/api/payments/sandbox/confirm",
    };
  }

  const callback = `${appBaseUrl()}/api/payments/webhook`;
  const response = await fetch(`${nowPaymentsBase()}/invoice`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env("NOWPAYMENTS_API_KEY"),
    },
    body: JSON.stringify({
      price_amount: amount,
      price_currency: "usd",
      pay_currency: "usdttrc20",
      order_id: undefined,
      order_description: `UMAIR_FX ${tier} subscription`,
      ipn_callback_url: callback,
      success_url: `${appBaseUrl()}/?paid=1`,
      cancel_url: `${appBaseUrl()}/?paid=0`,
    }),
  });
  const json = (await response.json().catch(() => null)) as
    | { id?: string | number; invoice_url?: string; message?: string }
    | null;
  if (!response.ok || !json?.invoice_url) {
    throw new Error(json?.message || "NOWPayments could not create an invoice");
  }
  const orderId = await insertOrder({
    userId: user.id,
    tier,
    amount,
    days,
    provider: "nowpayments",
    invoiceId: json.id == null ? null : String(json.id),
    checkoutUrl: json.invoice_url,
  });
  await sql(`update payment_orders set provider_invoice_id = $2 where id = $1`, [orderId, json.id == null ? orderId : String(json.id)]);
  return {
    ok: true,
    charged: false,
    sandbox: false,
    orderId,
    tier,
    amountUsdt: amount,
    days,
    checkoutUrl: json.invoice_url,
    payment: status,
  };
}

async function activatePaidOrder(order: OrderRow, paymentId: string, paidAmount: number) {
  if (order.credited_at || order.status === "paid") {
    return { credited: false, alreadyProcessed: true, orderId: order.id };
  }
  const expiresAt = new Date(Date.now() + order.days * 24 * 60 * 60 * 1000).toISOString();
  await sql(
    `update payment_orders
     set status = 'paid', provider_payment_id = $2, credited_at = now(), updated_at = now()
     where id = $1 and credited_at is null`,
    [order.id, paymentId],
  );
  const refreshed = await sql<OrderRow>(`select * from payment_orders where id = $1 limit 1`, [order.id]);
  if (!refreshed[0]?.credited_at) {
    return { credited: false, alreadyProcessed: true, orderId: order.id };
  }
  await sql(`update users set subscription_tier = $2, subscription_expires_at = $3 where id = $1`, [
    order.user_id,
    order.tier,
    expiresAt,
  ]);
  const { creditWallet } = await import("./wallet");
  await creditWallet({
    amountUsdt: paidAmount > 0 ? paidAmount : Number(order.amount_usdt),
    refType: "payment",
    refId: order.id,
    note: `${order.tier} subscription payment`,
  });
  await sql(
    `insert into subscription_events (id, user_id, tier, action, expires_at, actor_id, note)
     values ($1,$2,$3,'payment_confirmed',$4,$2,$5)`,
    [`sub_${randomBytes(8).toString("hex")}`, order.user_id, order.tier, expiresAt, `Paid order ${order.id}`],
  );
  return { credited: true, alreadyProcessed: false, orderId: order.id, expiresAt };
}

export async function confirmSandboxPayment(user: AuthUser, orderId: string) {
  if (paymentMode() !== "sandbox") throw new Error("Sandbox payments are disabled");
  const rows = await sql<OrderRow>(`select * from payment_orders where id = $1 limit 1`, [orderId]);
  const order = rows[0];
  if (!order) throw new Error("Payment order not found");
  if (order.user_id !== user.id && user.role !== "owner" && user.role !== "admin") {
    throw new Error("This payment belongs to another account");
  }
  if (order.provider !== "sandbox") throw new Error("This order is not a sandbox payment");
  return activatePaidOrder(order, `sandbox_${order.id}`, Number(order.amount_usdt));
}

export async function handlePaymentWebhook(payload: Record<string, unknown>, signature: string | null) {
  const mode = paymentMode();
  if (mode === "unconfigured") {
    return { ok: false, status: 503, error: "Payments are not configured" };
  }
  const valid =
    mode === "sandbox"
      ? verifySandboxSignature(payload, signature)
      : verifyNowPaymentsSignature(payload, signature, env("NOWPAYMENTS_IPN_SECRET"));
  if (!valid) return { ok: false, status: 401, error: "Invalid webhook signature" };

  const paymentId = String(payload.payment_id ?? payload.id ?? "");
  const invoiceId = payload.invoice_id == null ? "" : String(payload.invoice_id);
  const orderId = payload.order_id == null ? "" : String(payload.order_id);
  const paymentStatus = String(payload.payment_status ?? payload.status ?? "").toLowerCase();
  const eventKey = `${mode}:${paymentId || invoiceId || orderId}:${paymentStatus}`;
  if (!eventKey.replace(/[:]/g, "")) return { ok: false, status: 400, error: "Webhook is missing a payment id" };

  const inserted = await sql<{ id: string }>(
    `insert into payment_webhook_events (id, provider, event_key, payload)
     values ($1,$2,$3,$4::jsonb)
     on conflict (event_key) do nothing
     returning id`,
    [`wh_${randomBytes(8).toString("hex")}`, mode, eventKey, JSON.stringify(payload)],
  );
  if (!inserted[0]) return { ok: true, duplicate: true };

  if (paymentStatus !== "finished" && paymentStatus !== "confirmed" && paymentStatus !== "paid") {
    return { ok: true, ignored: true, paymentStatus };
  }

  const orders = await sql<OrderRow>(
    `select * from payment_orders
     where id = $1 or provider_invoice_id = $2 or provider_payment_id = $3
     order by created_at desc
     limit 1`,
    [orderId, invoiceId, paymentId],
  );
  const order = orders[0];
  if (!order) return { ok: false, status: 404, error: "Payment order not found" };
  const paidAmount = Number(payload.price_amount ?? payload.pay_amount ?? order.amount_usdt);
  const result = await activatePaidOrder(order, paymentId || `ipn_${order.id}`, paidAmount);
  return { ok: true, ...result };
}

export async function createProviderPayout(input: {
  withdrawalId: string;
  address: string;
  amount: number;
  currency: string;
}) {
  if (paymentMode() === "sandbox") {
    return { ok: true as const, txId: `sandbox_tx_${input.withdrawalId}`, payoutId: `sandbox_payout_${input.withdrawalId}` };
  }
  if (paymentMode() !== "nowpayments") {
    return { ok: false as const, error: "Payouts are not configured" };
  }
  const email = env("NOWPAYMENTS_EMAIL");
  const password = env("NOWPAYMENTS_PASSWORD");
  if (!email || !password) {
    return { ok: false as const, error: "NOWPayments payout login is not configured" };
  }
  const auth = await fetch(`${nowPaymentsBase()}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const authJson = (await auth.json().catch(() => null)) as { token?: string; message?: string } | null;
  if (!auth.ok || !authJson?.token) {
    return { ok: false as const, error: authJson?.message || "NOWPayments payout authentication failed" };
  }
  const payout = await fetch(`${nowPaymentsBase()}/payout`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env("NOWPAYMENTS_API_KEY"),
      Authorization: `Bearer ${authJson.token}`,
    },
    body: JSON.stringify({
      ipn_callback_url: `${appBaseUrl()}/api/payments/webhook`,
      withdrawals: [
        {
          address: input.address,
          currency: input.currency,
          amount: input.amount,
          unique_external_id: input.withdrawalId,
        },
      ],
    }),
  });
  const payoutJson = (await payout.json().catch(() => null)) as
    | { id?: string | number; withdrawals?: Array<{ id?: string | number; hash?: string }>; message?: string }
    | null;
  if (!payout.ok) {
    return { ok: false as const, error: payoutJson?.message || "NOWPayments payout failed" };
  }
  const first = payoutJson?.withdrawals?.[0];
  return {
    ok: true as const,
    payoutId: first?.id == null ? String(payoutJson?.id ?? input.withdrawalId) : String(first.id),
    txId: first?.hash ?? null,
  };
}
