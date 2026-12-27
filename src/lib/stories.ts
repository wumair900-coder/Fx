import { randomBytes } from "node:crypto";
import type { AuthUser } from "./auth";
import { isAdminRole } from "./access";
import {
  MAX_REPLY_TEXT,
  MAX_STORY_TEXT,
  STORY_TTL_MS,
  type SignalSnapshot,
  type StoryGradient,
  type StoryGroup,
  type StoryItem,
  type StoryKind,
  type StoryReply,
  type StoryStatus,
} from "./community-types";
import { sql } from "./db";
import { assertMediaSize, detectMediaKind, sanitizeText } from "./media";
import {
  isStoryExpired,
  normalizeGradient,
  parseImageDataUrl,
  parseSignalSnapshot,
  sanitizeOptionalCaption,
  sanitizeStoryText,
  viewerKeyFor,
} from "./story-validate";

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
  caption?: string | null;
  bg_gradient?: string | null;
  media_type?: string | null;
  signal_snapshot?: SignalSnapshot | string | null;
  image_data?: string | null;
  viewer_count?: number | string | null;
  viewed_by_me?: boolean | string | number | null;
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

function asKind(kind: string): StoryKind {
  if (kind === "image" || kind === "video" || kind === "signal") return kind;
  return "text";
}

function parseSnapshot(value: SignalSnapshot | string | null | undefined): SignalSnapshot | null {
  if (!value) return null;
  if (typeof value === "string") {
    try {
      return parseSignalSnapshot(JSON.parse(value));
    } catch {
      return null;
    }
  }
  try {
    return parseSignalSnapshot(value);
  } catch {
    return null;
  }
}

function toStory(row: StoryRow): StoryItem {
  const mediaUrl = row.media_id ? `/api/stories/media/${row.media_id}` : row.image_data || null;
  return {
    id: row.id,
    userId: row.user_id,
    userName: row.user_name,
    kind: asKind(row.kind),
    body: row.body,
    mediaUrl,
    status: (row.status === "approved" || row.status === "removed" ? row.status : "pending") as StoryStatus,
    createdAt: iso(row.created_at),
    expiresAt: iso(row.expires_at),
    likeCount: Number(row.like_count || 0),
    likedByMe: asBool(row.liked_by_me),
    replyCount: Number(row.reply_count || 0),
    caption: row.caption ?? (row.kind === "text" ? null : row.body),
    bgGradient: row.bg_gradient ? normalizeGradient(row.bg_gradient) : row.kind === "text" ? "emerald" : null,
    mediaType: row.media_type ?? null,
    signalSnapshot: parseSnapshot(row.signal_snapshot),
    viewerCount: Number(row.viewer_count || 0),
    viewedByMe: asBool(row.viewed_by_me),
  };
}

const STORY_SELECT = `
  s.id, s.user_id, u.name as user_name, s.kind, s.body, s.media_id, s.status, s.created_at, s.expires_at,
  s.caption, s.bg_gradient, s.media_type, s.signal_snapshot, s.image_data, s.viewer_count,
  (select count(*) from story_likes l where l.story_id = s.id) as like_count,
  (select count(*) from story_replies r where r.story_id = s.id) as reply_count
`;

export async function purgeExpiredStories() {
  await sql(`delete from story_views where story_id in (select id from stories where expires_at <= now())`);
  await sql(`delete from story_likes where story_id in (select id from stories where expires_at <= now())`);
  await sql(`delete from story_replies where story_id in (select id from stories where expires_at <= now())`);
  await sql(`delete from stories where expires_at <= now()`);
  await sql(
    `delete from story_media m
     where not exists (select 1 from stories s where s.media_id = m.id)`,
  );
}

function groupStories(rows: StoryRow[]): StoryGroup[] {
  const groups = new Map<string, StoryGroup>();
  for (const row of rows) {
    const story = toStory(row);
    const group = groups.get(story.userId) ?? {
      userId: story.userId,
      userName: story.userName,
      stories: [],
      hasUnviewed: false,
    };
    group.stories.push(story);
    groups.set(story.userId, group);
  }
  return [...groups.values()].map((group) => {
    group.stories.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    group.hasUnviewed = group.stories.some((story) => !story.viewedByMe);
    return group;
  });
}

export async function listActiveStories(viewer: AuthUser | null, visitorId?: string | null) {
  await purgeExpiredStories().catch(() => undefined);
  const admin = viewer ? isAdminRole(viewer.role) : false;
  let viewerKey = "";
  try {
    viewerKey = viewerKeyFor(viewer?.id, visitorId);
  } catch {
    viewerKey = viewer?.id ? `user:${viewer.id}` : "";
  }
  const rows = await sql<StoryRow>(
    `select ${STORY_SELECT},
            exists(select 1 from story_likes l where l.story_id = s.id and l.user_id = $1) as liked_by_me,
            exists(select 1 from story_views v where v.story_id = s.id and v.viewer_key = $3) as viewed_by_me
     from stories s
     join users u on u.id = s.user_id
     where s.expires_at > now()
       and s.status <> 'removed'
       and (s.status = 'approved' or $2 or s.user_id = $1)
     order by s.created_at desc`,
    [viewer?.id ?? "", admin, viewerKey],
  );
  return groupStories(rows);
}

export async function listStoriesForModeration() {
  await purgeExpiredStories().catch(() => undefined);
  const rows = await sql<StoryRow>(
    `select ${STORY_SELECT}, false as liked_by_me, false as viewed_by_me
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
  caption?: string | null;
  bgGradient?: string | null;
  imageData?: string | null;
  signalSnapshot?: unknown;
}) {
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + STORY_TTL_MS);
  const status = isAdminRole(input.user.role) ? "approved" : "pending";
  const caption = sanitizeOptionalCaption(input.caption ?? (input.kind === "text" ? null : input.body));
  const bgGradient: StoryGradient | null = input.kind === "text" ? normalizeGradient(input.bgGradient) : null;
  let body: string | null = null;
  let mediaId = input.mediaId ?? null;
  let mediaType: string | null = input.kind === "text" ? "text" : input.kind;
  let imageData: string | null = null;
  let signalSnapshot: SignalSnapshot | null = null;

  if (input.kind === "text") {
    body = sanitizeStoryText(input.body || "");
  } else if (input.body?.trim()) {
    body = sanitizeText(input.body, MAX_STORY_TEXT, "Story caption");
  } else if (caption) {
    body = caption;
  }

  if (input.imageData && (input.kind === "image" || input.kind === "signal")) {
    const parsed = parseImageDataUrl(input.imageData);
    const media = await saveStoryMedia(input.user.id, parsed.bytes, parsed.mimeType);
    mediaId = media.id;
    mediaType = media.mimeType;
    imageData = null;
  }

  if (input.kind === "signal") {
    if (input.signalSnapshot) signalSnapshot = parseSignalSnapshot(input.signalSnapshot);
    if (!signalSnapshot && !mediaId) throw new Error("Pick a live signal or upload a signal screenshot");
    mediaType = mediaType || "signal";
  }

  if (input.kind === "image" || input.kind === "video") {
    if (!mediaId) throw new Error("Media upload is required");
    const media = await sql<{ id: string; mime_type: string; user_id: string }>(
      `select id, mime_type, user_id from story_media where id = $1 limit 1`,
      [mediaId],
    );
    if (!media[0] || media[0].user_id !== input.user.id) throw new Error("Upload not found");
    const mime = media[0].mime_type;
    if (input.kind === "image" && !mime.startsWith("image/")) throw new Error("Image story requires an image upload");
    if (input.kind === "video" && !mime.startsWith("video/")) throw new Error("Video story requires a video upload");
    mediaType = mime;
  }

  const id = newId("story");
  await sql(
    `insert into stories (
       id, user_id, kind, body, media_id, status, created_at, expires_at,
       media_type, image_data, caption, bg_gradient, signal_snapshot, viewer_count
     ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,0)`,
    [
      id,
      input.user.id,
      input.kind,
      body,
      mediaId,
      status,
      createdAt.toISOString(),
      expiresAt.toISOString(),
      mediaType,
      imageData,
      caption,
      bgGradient,
      signalSnapshot ? JSON.stringify(signalSnapshot) : null,
    ],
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
  if (isStoryExpired(row.expires_at)) throw new Error("This story has expired");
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

export async function recordStoryView(storyId: string, viewer: AuthUser | null, visitorId?: unknown) {
  const story = await activeStory(storyId);
  if (story.status !== "approved" && story.user_id !== viewer?.id && !(viewer && isAdminRole(viewer.role))) {
    throw new Error("Story is awaiting moderation");
  }
  const viewerKey = viewerKeyFor(viewer?.id, visitorId);
  await sql(
    `insert into story_views (story_id, viewer_key, user_id) values ($1,$2,$3)
     on conflict (story_id, viewer_key) do nothing`,
    [storyId, viewerKey, viewer?.id ?? null],
  );
  const count = await sql<{ n: string | number }>(`select count(*) as n from story_views where story_id = $1`, [storyId]);
  const viewerCount = Number(count[0]?.n || 0);
  await sql(`update stories set viewer_count = $2 where id = $1`, [storyId, viewerCount]);
  return { storyId, viewerCount, viewed: true };
}

export async function deleteOwnStory(storyId: string, user: AuthUser) {
  const rows = await sql<{ id: string; user_id: string; media_id: string | null }>(
    `select id, user_id, media_id from stories where id = $1 limit 1`,
    [storyId],
  );
  const row = rows[0];
  if (!row) throw new Error("Story not found");
  if (row.user_id !== user.id && !isAdminRole(user.role)) throw new Error("You can only delete your own story");
  await sql(`delete from story_views where story_id = $1`, [storyId]);
  await sql(`delete from story_likes where story_id = $1`, [storyId]);
  await sql(`delete from story_replies where story_id = $1`, [storyId]);
  await sql(`delete from stories where id = $1`, [storyId]);
  if (row.media_id) {
    await sql(
      `delete from story_media m
       where m.id = $1 and not exists (select 1 from stories s where s.media_id = m.id)`,
      [row.media_id],
    );
  }
  return { id: storyId, deleted: true };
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
