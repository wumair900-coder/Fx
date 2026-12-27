import type { AuthUser } from "./auth";
import { asRole, normalizeTier } from "./access";
import { sql } from "./db";
import { getTickers } from "./mexc";
import { assignSubscription } from "./subscriptions";

function iso(value: string | Date | null | undefined) {
  if (!value) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

export async function listAdminUsers() {
  const rows = await sql<{
    id: string;
    email: string;
    name: string;
    role: string;
    subscription_tier: string | null;
    subscription_expires_at: string | Date | null;
    banned: boolean | string | null;
    muted_until: string | Date | null;
    ban_reason: string | null;
    created_at: string | Date;
  }>(
    `select id, email, name, role, subscription_tier, subscription_expires_at, banned, muted_until, ban_reason, created_at
     from users
     order by created_at desc
     limit 300`,
  );
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    name: row.name,
    role: asRole(row.role),
    subscriptionTier: normalizeTier(row.subscription_tier),
    subscriptionExpiresAt: iso(row.subscription_expires_at),
    banned: row.banned === true || row.banned === "t" || row.banned === "true",
    mutedUntil: iso(row.muted_until),
    banReason: row.ban_reason,
    createdAt: iso(row.created_at),
  }));
}

export async function updateAdminUser(
  actor: AuthUser,
  userId: string,
  patch: {
    role?: string;
    banned?: boolean;
    banReason?: string | null;
    muteMinutes?: number | null;
    tier?: string;
    days?: number;
  },
) {
  const rows = await sql<{ id: string; role: string }>(`select id, role from users where id = $1 limit 1`, [userId]);
  const target = rows[0];
  if (!target) throw new Error("User not found");
  if (target.role === "owner" && actor.role !== "owner") throw new Error("Only the owner can change the owner account");
  if (patch.role) {
    const role = asRole(patch.role);
    if (role === "owner") throw new Error("Owner role cannot be assigned here");
    if (target.role === "owner") throw new Error("The owner role cannot be changed");
    if (role === "admin" && actor.role !== "owner") throw new Error("Only the owner can grant admin");
    await sql(`update users set role = $2 where id = $1`, [userId, role]);
  }
  if (typeof patch.banned === "boolean") {
    if (target.role === "owner") throw new Error("The owner cannot be banned");
    await sql(`update users set banned = $2, ban_reason = $3 where id = $1`, [
      userId,
      patch.banned,
      patch.banned ? patch.banReason || "Banned by admin" : null,
    ]);
    if (patch.banned) await sql(`delete from user_sessions where user_id = $1`, [userId]);
  }
  if (patch.muteMinutes !== undefined) {
    if (patch.muteMinutes == null || patch.muteMinutes <= 0) {
      await sql(`update users set muted_until = null where id = $1`, [userId]);
    } else {
      const until = new Date(Date.now() + Math.min(60 * 24 * 30, patch.muteMinutes) * 60_000).toISOString();
      await sql(`update users set muted_until = $2 where id = $1`, [userId, until]);
    }
  }
  if (patch.tier) {
    await assignSubscription({ userId, tier: patch.tier, days: patch.days, actorId: actor.id });
  }
  const users = await listAdminUsers();
  return users.find((user) => user.id === userId);
}

export async function listAdminSignals() {
  const rows = await sql<{
    id: string;
    symbol: string;
    direction: string;
    timeframe: string;
    status: string;
    entry: number;
    tp1: number;
    tp2: number;
    tp3: number;
    sl: number;
    created_at: string | Date;
    closed_at: string | Date | null;
  }>(
    `select id, symbol, direction, timeframe, status, entry, tp1, tp2, tp3, sl, created_at, closed_at
     from signals
     order by created_at desc
     limit 200`,
  );
  return rows.map((row) => ({
    id: row.id,
    symbol: row.symbol,
    direction: row.direction,
    timeframe: row.timeframe,
    status: row.status,
    entry: Number(row.entry),
    tp1: Number(row.tp1),
    tp2: Number(row.tp2),
    tp3: Number(row.tp3),
    sl: Number(row.sl),
    createdAt: iso(row.created_at),
    closedAt: iso(row.closed_at),
  }));
}

export async function cancelSignal(signalId: string, admin: AuthUser) {
  const rows = await sql<{
    id: string;
    entry: number;
    tp1: number;
    tp2: number;
    tp3: number;
    sl: number;
    created_at: string | Date;
    status: string;
  }>(`select id, entry, tp1, tp2, tp3, sl, created_at, status from signals where id = $1 limit 1`, [signalId]);
  const row = rows[0];
  if (!row) throw new Error("Signal not found");
  if (row.status === "CANCELLED") return { id: signalId, status: "CANCELLED", alreadyCancelled: true };
  await sql(
    `update signals
     set status = 'CANCELLED', closed_at = coalesce(closed_at, now()), close_reason = $2, updated_at = now()
     where id = $1
       and entry = $3 and tp1 = $4 and tp2 = $5 and tp3 = $6 and sl = $7`,
    [signalId, `Cancelled by ${admin.name}`, row.entry, row.tp1, row.tp2, row.tp3, row.sl],
  );
  await sql(
    `update signal_history
     set status = 'CANCELLED', updated_at = now()
     where id = $1`,
    [signalId],
  );
  await sql(
    `insert into signal_events (id, signal_id, event_type, status, details)
     values ($1,$2,'CANCELLED','CANCELLED',$3::jsonb)`,
    [`evt_${signalId}_cancel`, signalId, JSON.stringify({ adminId: admin.id, keptHistory: true })],
  );
  const kept = await sql<{ entry: number; tp1: number; sl: number; created_at: string | Date; status: string }>(
    `select entry, tp1, sl, created_at, status from signals where id = $1`,
    [signalId],
  );
  return {
    id: signalId,
    status: kept[0]?.status,
    entry: Number(kept[0]?.entry),
    tp1: Number(kept[0]?.tp1),
    sl: Number(kept[0]?.sl),
    createdAt: iso(kept[0]?.created_at),
  };
}

export async function adminAnalytics() {
  const [users, stories, messages, signals, reports, premium] = await Promise.all([
    sql<{ n: string | number }>(`select count(*) as n from users`),
    sql<{ n: string | number }>(`select count(*) as n from stories`),
    sql<{ n: string | number }>(`select count(*) as n from chat_messages where deleted_at is null`),
    sql<{ n: string | number }>(`select count(*) as n from signals`),
    sql<{ n: string | number }>(`select count(*) as n from chat_reports where status = 'open'`),
    sql<{ n: string | number }>(`select count(*) as n from users where subscription_tier in ('premium','vip')`),
  ]);
  return {
    users: Number(users[0]?.n || 0),
    stories: Number(stories[0]?.n || 0),
    messages: Number(messages[0]?.n || 0),
    signals: Number(signals[0]?.n || 0),
    openReports: Number(reports[0]?.n || 0),
    paidMembers: Number(premium[0]?.n || 0),
  };
}

export async function adminHealth() {
  let dbOk = false;
  let dbError: string | null = null;
  try {
    await sql(`select 1 as ok`);
    dbOk = true;
  } catch (error) {
    dbError = error instanceof Error ? error.message : "Database check failed";
  }

  let mexcOk = false;
  let mexcError: string | null = null;
  let btcPrice: number | null = null;
  let mexcSource: string | null = null;
  try {
    const tickers = await getTickers();
    const btc = tickers.data.find((ticker) => ticker.symbol === "BTC_USDT");
    mexcOk = Boolean(btc && btc.lastPrice > 0);
    btcPrice = btc?.lastPrice ?? null;
    mexcSource = tickers.meta.source;
    if (!mexcOk) mexcError = "MEXC ticker response did not include a live BTC_USDT price";
  } catch (error) {
    mexcError = error instanceof Error ? error.message : "MEXC API check failed";
  }

  return {
    database: { ok: dbOk, error: dbError, provider: process.env.DATABASE_URL ? "postgres" : "pglite" },
    mexc: { ok: mexcOk, error: mexcError, source: mexcSource, btcPrice },
    checkedAt: new Date().toISOString(),
  };
}

const NOTIFY_KEYS = ["notify_signals", "notify_chat", "notify_stories", "notify_announcements"] as const;

export async function getNotificationSettings() {
  const rows = await sql<{ key: string; value: string }>(
    `select key, value from app_settings where key in ('notify_signals','notify_chat','notify_stories','notify_announcements')`,
  );
  const map = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return {
    signals: map.notify_signals !== "0",
    chat: map.notify_chat !== "0",
    stories: map.notify_stories !== "0",
    announcements: map.notify_announcements !== "0",
  };
}

export async function updateNotificationSettings(patch: Partial<Record<"signals" | "chat" | "stories" | "announcements", boolean>>) {
  const current = await getNotificationSettings();
  const next = { ...current, ...patch };
  const pairs: Array<[string, string]> = [
    ["notify_signals", next.signals ? "1" : "0"],
    ["notify_chat", next.chat ? "1" : "0"],
    ["notify_stories", next.stories ? "1" : "0"],
    ["notify_announcements", next.announcements ? "1" : "0"],
  ];
  for (const [key, value] of pairs) {
    if (!NOTIFY_KEYS.includes(key as (typeof NOTIFY_KEYS)[number])) continue;
    await sql(
      `insert into app_settings (key, value) values ($1,$2)
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [key, value],
    );
  }
  return next;
}
