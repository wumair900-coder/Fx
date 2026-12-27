import { randomBytes } from "node:crypto";
import type { AuthUser } from "./auth";
import { isAdminRole } from "./access";
import {
  MAX_REPLY_TEXT,
  MAX_STORY_TEXT,
  STORY_TTL_MS,
  type StoryGroup,
  type StoryItem,
  type StoryKind,
  type StoryReply,
  type StoryStatus,
} from "./community-types";
import { sql } from "./db";
import { assertMediaSize, detectMediaKind, sanitizeText } from "./media";

type StoryRow = {
  id: string;
  user_id: string;
  user_name: string;
  kind: string;
  body: string | null;
  media_id: string | null;
  status: string;
  created_at: string | Date;
  expires_at: string | Date;
  like_count: number | string;
  liked_by_me: boolean | string | number | null;
  reply_count: number | string;
};

function iso(value: string | Date) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function asBool(value: unknown) {
  return value === true || value === "t" || value === "true" || value === 1 || value === "1";
}

function newId(prefix: string) {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

function toStory(row: StoryRow): StoryItem {
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    kind: (row.kind === "image" || row.kind === "video" ? row.kind : "text") as StoryKind,
    body: row.body,
    mediaUrl: row.media_id ? `/api/stories/media/${row.media_id}` : null,
    status: (row.status === "approved" || row.status === "removed" ? row.status : "pending") as StoryStatus,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    likeCount: Number(row.like_count || 0),
    likedByMe: asBool(row.liked_by_me),
    replyCount: Number(row.reply_count || 0),
  };
}

const STORY_SELECT = `
  s.id, s.user_id, u.name as user_name, s.kind, s.body, s.media_id, s.status, s.created_at, s.expires_at,
  (select count(*) from story_likes l where l.story_id = s.id) as like_count,
  (select count(*) from story_replies r where r.story_id = s.id) as reply_count
`;

export async function listActiveStories(viewer: AuthUser | null) {
  const admin = viewer ? isAdminRole(viewer.role) : false;
  const rows = await sql<StoryRow>(
    `select ${STORY_SELECT},
            exists(select 1 from story_likes l where l.story_id = s.id and l.user_id = $1) as liked_by_me
     from stories s
     join users u on u.id = s.user_id
     where s.expires_at > now()
       and s.status <> 'removed'
       and (s.status = 'approved' or $2 or s.user_id = $1)
     order by s.created_at desc`,
    [viewer?.id ?? "", admin],
  );
  const groups = new Map<string, StoryGroup>();
  for (const row of rows) {
    const story = toStory(row);
    const group = groups.get(story.userId) ?? { userId: story.userId, userName: story.userName, stories: [] };
    group.stories.push(story);
    groups.set(story.userId, group);
  }
  return [...groups.values()];
}

export async function listStoriesForModeration() {
  const rows = await sql<StoryRow>(
    `select ${STORY_SELECT}, false as liked_by_me
     from stories s
     join users u on u.id = s.user_id
     where s.expires_at > now()
     order by case when s.status = 'pending' then 0 else 1 end, s.created_at desc`,
  );
  return rows.map(toStory);
}

export async function saveStoryMedia(userId: string, bytes: Uint8Array, declaredType: string) {
  const detected = detectMediaKind(bytes, declaredType);
  assertMediaSize(detected.kind, bytes.byteLength);
  const id = newId("media");
  await sql(
    `insert into story_media (id, user_id, mime_type, byte_size, data_base64) values ($1,$2,$3,$4,$5)`,
    [id, userId, detected.mimeType, bytes.byteLength, Buffer.from(bytes).toString("base64")],
  );
  return { id, kind: detected.kind, mimeType: detected.mimeType };
}

export async function readStoryMedia(mediaId: string) {
  const rows = await sql<{ mime_type: string; data_base64: string; user_id: string }>(
    `select m.mime_type, m.data_base64, m.user_id
     from story_media m
     join stories s on s.media_id = m.id
     where m.id = $1 and s.expires_at > now() and s.status <> 'removed'
     limit 1`,
    [mediaId],
  );
  const row = rows[0];
  if (!row) return null;
  return { mimeType: row.mime_type, bytes: Buffer.from(row.data_base64, "base64"), userId: row.user_id };
}

export async function createStory(input: {
  user: AuthUser;
  kind: StoryKind;
  body?: string | null;
  mediaId?: string | null;
}) {
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + STORY_TTL_MS);
  const status = isAdminRole(input.user.role) ? "approved" : "pending";
  let body: string | null = null;
  if (input.kind === "text") {
    body = sanitizeText(input.body || "", MAX_STORY_TEXT, "Story text");
  } else if (input.body?.trim()) {
    body = sanitizeText(input.body, MAX_STORY_TEXT, "Story caption");
  }
  if (input.kind !== "text") {
    if (!input.mediaId) throw new Error("Media upload is required");
    const media = await sql<{ id: string; mime_type: string; user_id: string }>(
      `select id, mime_type, user_id from story_media where id = $1 limit 1`,
      [input.mediaId],
    );
    if (!media[0] || media[0].user_id !== input.user.id) throw new Error("Upload not found");
    const mime = media[0].mime_type;
    if (input.kind === "image" && !mime.startsWith("image/")) throw new Error("Image story requires an image upload");
    if (input.kind === "video" && !mime.startsWith("video/")) throw new Error("Video story requires a video upload");
  }
  const id = newId("story");
  await sql(
    `insert into stories (id, user_id, kind, body, media_id, status, created_at, expires_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [id, input.user.id, input.kind, body, input.mediaId ?? null, status, createdAt.toISOString(), expiresAt.toISOString()],
  );
  return { id, status, createdAt: createdAt.toISOString(), expiresAt: expiresAt.toISOString() };
}

async function activeStory(storyId: string) {
  const rows = await sql<{ id: string; user_id: string; status: string; expires_at: string | Date }>(
    `select id, user_id, status, expires_at from stories where id = $1 limit 1`,
    [storyId],
  );
  const row = rows[0];
  if (!row) throw new Error("Story not found");
  if (new Date(row.expires_at).getTime() <= Date.now()) throw new Error("This story has expired");
  if (row.status === "removed") throw new Error("Story not found");
  return row;
}

export async function likeStory(storyId: string, user: AuthUser) {
  const story = await activeStory(storyId);
  if (story.status !== "approved" && story.user_id !== user.id && !isAdminRole(user.role)) {
    throw new Error("Story is awaiting moderation");
  }
  await sql(
    `insert into story_likes (story_id, user_id) values ($1,$2)
     on conflict (story_id, user_id) do nothing`,
    [storyId, user.id],
  );
  const count = await sql<{ n: string | number }>(`select count(*) as n from story_likes where story_id = $1`, [storyId]);
  return { liked: true, likeCount: Number(count[0]?.n || 0) };
}

export async function unlikeStory(storyId: string, userId: string) {
  await sql(`delete from story_likes where story_id = $1 and user_id = $2`, [storyId, userId]);
  const count = await sql<{ n: string | number }>(`select count(*) as n from story_likes where story_id = $1`, [storyId]);
  return { liked: false, likeCount: Number(count[0]?.n || 0) };
}

export async function replyToStory(storyId: string, user: AuthUser, bodyInput: string) {
  const story = await activeStory(storyId);
  if (story.status !== "approved" && story.user_id !== user.id && !isAdminRole(user.role)) {
    throw new Error("Story is awaiting moderation");
  }
  const body = sanitizeText(bodyInput, MAX_REPLY_TEXT, "Reply");
  const id = newId("reply");
  await sql(`insert into story_replies (id, story_id, user_id, body) values ($1,$2,$3,$4)`, [id, storyId, user.id, body]);
  return { id, storyId, body, createdAt: new Date().toISOString() };
}

export async function listStoryReplies(storyId: string, viewer: AuthUser | null) {
  const story = await activeStory(storyId);
  if (story.status !== "approved" && story.user_id !== viewer?.id && !(viewer && isAdminRole(viewer.role))) {
    throw new Error("Story is awaiting moderation");
  }
  const rows = await sql<{
    id: string;
    story_id: string;
    user_id: string;
    user_name: string;
    body: string;
    created_at: string | Date;
  }>(
    `select r.id, r.story_id, r.user_id, u.name as user_name, r.body, r.created_at
     from story_replies r
     join users u on u.id = r.user_id
     where r.story_id = $1
     order by r.created_at asc`,
    [storyId],
  );
  return rows.map(
    (row): StoryReply => ({
      id: row.id,
      storyId: row.story_id,
      userId: row.user_id,
      userName: row.user_name,
      body: row.body,
      createdAt: iso(row.created_at),
    }),
  );
}

export async function moderateStory(storyId: string, admin: AuthUser, action: "approve" | "remove") {
  const status = action === "approve" ? "approved" : "removed";
  const existing = await sql<{ id: string }>(`select id from stories where id = $1 limit 1`, [storyId]);
  if (!existing[0]) throw new Error("Story not found");
  await sql(
    `update stories set status = $2, moderated_at = now(), moderated_by = $3 where id = $1`,
    [storyId, status, admin.id],
  );
  return { id: storyId, status };
}
