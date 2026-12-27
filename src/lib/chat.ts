import { randomBytes } from "node:crypto";
import type { AuthUser } from "./auth";
import { hasTier, isAdminRole } from "./access";
import {
  CHAT_RATE_LIMIT,
  CHAT_RATE_WINDOW_MS,
  MAX_CHAT_TEXT,
  type ChatMessage,
  type ChatReport,
  type ChatRoom,
  type ChatRoomKind,
  type SubscriptionTier,
} from "./community-types";
import { sql } from "./db";
import { sanitizeText } from "./media";

function newId(prefix: string) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

function iso(value: string | Date) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function roomFromRow(row: { id: string; title: string; kind: string; min_tier: string }): ChatRoom {
  return {
    id: row.id,
    title: row.title,
    kind: (row.kind === "coin" || row.kind === "signal" ? row.kind : "public") as ChatRoomKind,
    minTier: (row.min_tier === "premium" || row.min_tier === "vip" ? row.min_tier : "free") as SubscriptionTier,
  };
}

export function normalizeRoomId(value: string) {
  return value.trim().toUpperCase().replace(/[^A-Z0-9_]/g, "");
}

export function isPairRoomId(roomId: string) {
  return /^[A-Z0-9]{2,20}_USDT$/.test(roomId);
}

export async function listChatRooms() {
  const rows = await sql<{ id: string; title: string; kind: string; min_tier: string }>(
    `select id, title, kind, min_tier from chat_rooms order by
       case id when 'GENERAL' then 0 when 'BTC_USDT' then 1 when 'ETH_USDT' then 2 when 'SOL_USDT' then 3 when 'LONG' then 4 when 'SHORT' then 5 else 6 end,
       id`,
  );
  return rows.map(roomFromRow);
}

export async function ensureChatRoom(roomIdInput: string) {
  const roomId = normalizeRoomId(roomIdInput);
  if (!roomId) throw new Error("Room is required");
  const existing = await sql<{ id: string; title: string; kind: string; min_tier: string }>(
    `select id, title, kind, min_tier from chat_rooms where id = $1 limit 1`,
    [roomId],
  );
  if (existing[0]) return roomFromRow(existing[0]);
  if (!isPairRoomId(roomId)) throw new Error("Unknown chat room");
  await sql(
    `insert into chat_rooms (id, title, kind, min_tier) values ($1,$2,'coin','premium')
     on conflict (id) do nothing`,
    [roomId, roomId.replace("_", "/")],
  );
  return { id: roomId, title: roomId.replace("_", "/"), kind: "coin" as const, minTier: "premium" as const };
}

export function assertRoomAccess(user: AuthUser | null, room: ChatRoom) {
  if (room.minTier === "free") return;
  if (!user) throw new Error("Sign in required");
  if (!hasTier(user, room.minTier)) {
    throw new Error(`${room.minTier === "vip" ? "VIP" : "Premium"} membership required for this room`);
  }
}

async function blockedIds(userId: string | undefined) {
  if (!userId) return new Set<string>();
  const rows = await sql<{ blocked_id: string }>(`select blocked_id from user_blocks where blocker_id = $1`, [userId]);
  return new Set(rows.map((row) => row.blocked_id));
}

export async function listChatMessages(roomIdInput: string, viewer: AuthUser | null, after?: string | null) {
  const room = await ensureChatRoom(roomIdInput);
  assertRoomAccess(viewer, room);
  const hidden = await blockedIds(viewer?.id);
  const rows = await sql<{
    id: string;
    room_id: string;
    user_id: string;
    user_name: string;
    body: string;
    created_at: string | Date;
  }>(
    after
      ? `select m.id, m.room_id, m.user_id, u.name as user_name, m.body, m.created_at
         from chat_messages m
         join users u on u.id = m.user_id
         where m.room_id = $1 and m.deleted_at is null and m.created_at > $2
         order by m.created_at asc
         limit 200`
      : `select m.id, m.room_id, m.user_id, u.name as user_name, m.body, m.created_at
         from chat_messages m
         join users u on u.id = m.user_id
         where m.room_id = $1 and m.deleted_at is null
         order by m.created_at desc
         limit 100`,
    after ? [room.id, after] : [room.id],
  );
  const messages = rows
    .filter((row) => !hidden.has(row.user_id))
    .map(
      (row): ChatMessage => ({
        id: row.id,
        roomId: row.room_id,
        userId: row.user_id,
        userName: row.user_name,
        body: row.body,
        createdAt: iso(row.created_at),
      }),
    );
  return { room, messages: after ? messages : messages.reverse() };
}

async function assertCanSpeak(user: AuthUser) {
  if (user.banned) throw new Error("This account is banned");
  if (user.mutedUntil && new Date(user.mutedUntil).getTime() > Date.now()) {
    throw new Error("You are muted and cannot send messages");
  }
}

async function assertRateLimit(userId: string) {
  const since = new Date(Date.now() - CHAT_RATE_WINDOW_MS).toISOString();
  const rows = await sql<{ n: string | number }>(
    `select count(*) as n from chat_messages where user_id = $1 and created_at > $2`,
    [userId, since],
  );
  if (Number(rows[0]?.n || 0) >= CHAT_RATE_LIMIT) {
    throw new Error("You are sending messages too quickly. Wait a few seconds and try again.");
  }
  const last = await sql<{ body: string; created_at: string | Date }>(
    `select body, created_at from chat_messages where user_id = $1 order by created_at desc limit 1`,
    [userId],
  );
  return last[0] ?? null;
}

export async function postChatMessage(roomIdInput: string, user: AuthUser, bodyInput: string) {
  await assertCanSpeak(user);
  const room = await ensureChatRoom(roomIdInput);
  assertRoomAccess(user, room);
  const body = sanitizeText(bodyInput, MAX_CHAT_TEXT, "Message");
  const last = await assertRateLimit(user.id);
  if (last && last.body === body && Date.now() - new Date(last.created_at).getTime() < 10_000) {
    throw new Error("Duplicate message blocked");
  }
  const id = newId("msg");
  const createdAt = new Date().toISOString();
  await sql(`insert into chat_messages (id, room_id, user_id, body, created_at) values ($1,$2,$3,$4,$5)`, [
    id,
    room.id,
    user.id,
    body,
    createdAt,
  ]);
  return { id, roomId: room.id, userId: user.id, userName: user.name, body, createdAt } satisfies ChatMessage;
}

export async function deleteChatMessage(messageId: string, admin: AuthUser) {
  const existing = await sql<{ id: string }>(`select id from chat_messages where id = $1 limit 1`, [messageId]);
  if (!existing[0]) throw new Error("Message not found");
  await sql(`update chat_messages set deleted_at = now(), deleted_by = $2 where id = $1`, [messageId, admin.id]);
  return { id: messageId, deleted: true };
}

export async function reportChat(input: {
  reporter: AuthUser;
  messageId?: string | null;
  reportedUserId?: string | null;
  reason: string;
}) {
  const reason = sanitizeText(input.reason, 280, "Report reason");
  let reportedUserId = input.reportedUserId || null;
  if (input.messageId) {
    const rows = await sql<{ user_id: string }>(`select user_id from chat_messages where id = $1 limit 1`, [input.messageId]);
    if (!rows[0]) throw new Error("Message not found");
    reportedUserId = rows[0].user_id;
  }
  if (!reportedUserId && !input.messageId) throw new Error("Report a message or a user");
  if (reportedUserId === input.reporter.id) throw new Error("You cannot report yourself");
  const id = newId("report");
  await sql(
    `insert into chat_reports (id, reporter_id, message_id, reported_user_id, reason) values ($1,$2,$3,$4,$5)`,
    [id, input.reporter.id, input.messageId ?? null, reportedUserId, reason],
  );
  return { id, status: "open" };
}

export async function blockUser(blockerId: string, blockedId: string) {
  if (blockerId === blockedId) throw new Error("You cannot block yourself");
  const existing = await sql<{ id: string }>(`select id from users where id = $1 limit 1`, [blockedId]);
  if (!existing[0]) throw new Error("User not found");
  await sql(
    `insert into user_blocks (blocker_id, blocked_id) values ($1,$2)
     on conflict (blocker_id, blocked_id) do nothing`,
    [blockerId, blockedId],
  );
  return { blockedId, blocked: true };
}

export async function unblockUser(blockerId: string, blockedId: string) {
  await sql(`delete from user_blocks where blocker_id = $1 and blocked_id = $2`, [blockerId, blockedId]);
  return { blockedId, blocked: false };
}

export async function listBlocks(userId: string) {
  return sql<{ blocked_id: string; name: string }>(
    `select b.blocked_id, u.name from user_blocks b join users u on u.id = b.blocked_id where b.blocker_id = $1`,
    [userId],
  );
}

export async function listChatReports() {
  const rows = await sql<{
    id: string;
    reporter_id: string;
    reporter_name: string;
    message_id: string | null;
    reported_user_id: string | null;
    reported_user_name: string | null;
    reason: string;
    status: string;
    created_at: string | Date;
  }>(
    `select r.id, r.reporter_id, reporter.name as reporter_name, r.message_id, r.reported_user_id,
            reported.name as reported_user_name, r.reason, r.status, r.created_at
     from chat_reports r
     join users reporter on reporter.id = r.reporter_id
     left join users reported on reported.id = r.reported_user_id
     order by case when r.status = 'open' then 0 else 1 end, r.created_at desc
     limit 200`,
  );
  return rows.map(
    (row): ChatReport => ({
      id: row.id,
      reporterId: row.reporter_id,
      reporterName: row.reporter_name,
      messageId: row.message_id,
      reportedUserId: row.reported_user_id,
      reportedUserName: row.reported_user_name,
      reason: row.reason,
      status: row.status,
      createdAt: iso(row.created_at),
    }),
  );
}

export async function resolveChatReport(reportId: string, admin: AuthUser, status: "resolved" | "dismissed") {
  const existing = await sql<{ id: string }>(`select id from chat_reports where id = $1 limit 1`, [reportId]);
  if (!existing[0]) throw new Error("Report not found");
  await sql(`update chat_reports set status = $2, resolved_at = now(), resolved_by = $3 where id = $1`, [
    reportId,
    status,
    admin.id,
  ]);
  return { id: reportId, status };
}

export async function listRecentChatForAdmin() {
  const rows = await sql<{
    id: string;
    room_id: string;
    user_id: string;
    user_name: string;
    body: string;
    created_at: string | Date;
    deleted_at: string | Date | null;
  }>(
    `select m.id, m.room_id, m.user_id, u.name as user_name, m.body, m.created_at, m.deleted_at
     from chat_messages m
     join users u on u.id = m.user_id
     order by m.created_at desc
     limit 100`,
  );
  return rows.map((row) => ({
    id: row.id,
    roomId: row.room_id,
    userId: row.user_id,
    userName: row.user_name,
    body: row.body,
    createdAt: iso(row.created_at),
    deleted: Boolean(row.deleted_at),
  }));
}

export function adminCanModerate(user: AuthUser) {
  return isAdminRole(user.role);
}
