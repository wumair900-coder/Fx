import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  isStoryExpired,
  parseImageDataUrl,
  parseSignalSnapshot,
  remainingStoryHours,
  sanitizeOptionalCaption,
  sanitizeStoryText,
  storyExpiryIso,
  viewerKeyFor,
} from "../src/lib/story-validate.ts";
import { STORY_TTL_MS } from "../src/lib/community-types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cookieHeader(response: Response) {
  const raw = response.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

async function json<T>(response: Response) {
  return (await response.json()) as T;
}

const TINY_JPEG =
  "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDAQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/wgARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAv/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AKwAB/9k=";

async function main() {
  assert(sanitizeStoryText("  BTC   long  ") === "BTC long", "story text should collapse whitespace");
  let threw = false;
  try {
    sanitizeStoryText("   ");
  } catch {
    threw = true;
  }
  assert(threw, "empty story text should fail validation");
  assert(sanitizeOptionalCaption("  ") === null, "blank caption should be optional");
  assert(sanitizeOptionalCaption(" Watching BTC ") === "Watching BTC", "caption should trim");

  const created = new Date("2026-12-27T09:00:00.000Z");
  const expires = storyExpiryIso(created);
  assert(new Date(expires).getTime() - created.getTime() === STORY_TTL_MS, "expiry helper should add 24h");
  assert(!isStoryExpired(expires, created.getTime() + STORY_TTL_MS - 1000), "story should still be live before 24h");
  assert(isStoryExpired(expires, created.getTime() + STORY_TTL_MS + 1000), "story should expire after 24h");
  assert(remainingStoryHours(expires, created.getTime()) === 24, "fresh story should show 24h remaining");

  const image = parseImageDataUrl(TINY_JPEG);
  assert(image.mimeType === "image/jpeg" && image.bytes.byteLength > 0, "jpeg data URL should parse");
  threw = false;
  try {
    parseImageDataUrl("not-an-image");
  } catch {
    threw = true;
  }
  assert(threw, "invalid image data should fail");

  const snapshot = parseSignalSnapshot({
    symbol: "btc_usdt",
    direction: "long",
    timeframe: "1h",
    entry: 100,
    tp1: 101,
    tp2: 102,
    tp3: 103,
    sl: 99,
    leverage: 20,
    timestamp: "2026-12-27T09:00:00.000Z",
    priceScale: 2,
  });
  assert(snapshot.symbol === "BTC_USDT" && snapshot.direction === "LONG", "signal snapshot should normalize");
  assert(viewerKeyFor("user_1", null) === "user:user_1", "signed-in viewers should key by user id");
  assert(viewerKeyFor(null, "visitor_abc123") === "anon:visitor_abc123", "anonymous viewers should key by visitor id");
  threw = false;
  try {
    viewerKeyFor(null, "bad");
  } catch {
    threw = true;
  }
  assert(threw, "short visitor ids should be rejected");

  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-stories-"));

  const { sql } = await import("../src/lib/db.ts");
  const signup = await import("../src/app/api/auth/signup/route.ts");
  const stories = await import("../src/app/api/stories/route.ts");
  const viewRoute = await import("../src/app/api/stories/[id]/view/route.ts");
  const deleteRoute = await import("../src/app/api/stories/[id]/route.ts");

  const unauth = await stories.POST(
    new Request("http://local/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "text", body: "Should fail" }),
    }),
  );
  assert(unauth.status === 401, `unsigned story posts should 401, got ${unauth.status}`);

  const ownerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "stories-owner@umair.fx", password: "owner-pass-1", name: "Umair" }),
    }),
  );
  const ownerCookie = cookieHeader(ownerRes);
  assert(ownerRes.ok, "owner signup failed");

  const textPost = await stories.POST(
    new Request("http://local/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ kind: "text", body: "KSA session looking strong.", bgGradient: "gold", caption: "Desk note" }),
    }),
  );
  const textJson = await json<{ story?: { id: string; expiresAt: string; createdAt: string; status: string }; error?: string }>(textPost);
  assert(textPost.ok && textJson.story?.id, `text story failed: ${textJson.error}`);
  const ttl = new Date(textJson.story!.expiresAt).getTime() - new Date(textJson.story!.createdAt).getTime();
  assert(Math.abs(ttl - STORY_TTL_MS) < 2000, `story expiry should be 24h, got ${ttl}`);
  assert(textJson.story?.status === "approved", "owner stories should publish immediately");

  const imagePost = await stories.POST(
    new Request("http://local/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ kind: "image", imageData: TINY_JPEG, caption: "Chart snap" }),
    }),
  );
  const imageJson = await json<{ story?: { id: string }; error?: string }>(imagePost);
  assert(imagePost.ok && imageJson.story?.id, `image story failed: ${imageJson.error}`);

  const signalPost = await stories.POST(
    new Request("http://local/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({
        kind: "signal",
        caption: "Live BTC setup",
        signalSnapshot: snapshot,
      }),
    }),
  );
  const signalJson = await json<{ story?: { id: string }; error?: string }>(signalPost);
  assert(signalPost.ok && signalJson.story?.id, `signal story failed: ${signalJson.error}`);

  const listed = await stories.GET(new Request("http://local/api/stories?visitorId=visitor_abc123"));
  const listedJson = await json<{
    groups?: Array<{ stories: Array<{ id: string; kind: string; viewerCount: number; bgGradient: string | null }> }>;
  }>(listed);
  const liveStories = (listedJson.groups || []).flatMap((group) => group.stories);
  assert(liveStories.some((story) => story.id === textJson.story!.id && story.bgGradient === "gold"), "text story should persist");
  assert(liveStories.some((story) => story.id === imageJson.story!.id && story.kind === "image"), "image story should persist");
  assert(liveStories.some((story) => story.id === signalJson.story!.id && story.kind === "signal"), "signal story should persist");

  const viewOnce = await viewRoute.POST(
    new Request(`http://local/api/stories/${textJson.story!.id}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId: "visitor_abc123" }),
    }),
    { params: Promise.resolve({ id: textJson.story!.id }) },
  );
  const viewOnceJson = await json<{ viewerCount?: number }>(viewOnce);
  assert(viewOnce.ok && viewOnceJson.viewerCount === 1, `first view should count once, got ${viewOnceJson.viewerCount}`);

  const viewTwice = await viewRoute.POST(
    new Request(`http://local/api/stories/${textJson.story!.id}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId: "visitor_abc123" }),
    }),
    { params: Promise.resolve({ id: textJson.story!.id }) },
  );
  const viewTwiceJson = await json<{ viewerCount?: number }>(viewTwice);
  assert(viewTwice.ok && viewTwiceJson.viewerCount === 1, "repeat views from the same visitor must not increment");

  const viewOther = await viewRoute.POST(
    new Request(`http://local/api/stories/${textJson.story!.id}/view`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ visitorId: "visitor_xyz98765" }),
    }),
    { params: Promise.resolve({ id: textJson.story!.id }) },
  );
  const viewOtherJson = await json<{ viewerCount?: number }>(viewOther);
  assert(viewOther.ok && viewOtherJson.viewerCount === 2, "a second visitor should increment the count");

  const persisted = await stories.GET(new Request("http://local/api/stories?visitorId=visitor_abc123"));
  const persistedJson = await json<{ groups?: Array<{ stories: Array<{ id: string; viewerCount: number; viewedByMe: boolean }> }> }>(persisted);
  const persistedStory = (persistedJson.groups || []).flatMap((group) => group.stories).find((story) => story.id === textJson.story!.id);
  assert(persistedStory?.viewerCount === 2, "viewer count should persist across reloads");
  assert(persistedStory?.viewedByMe === true, "reload should remember the visitor already viewed the story");

  await sql(`update stories set expires_at = now() - interval '1 minute' where id = $1`, [imageJson.story!.id]);
  const expired = await stories.GET(new Request("http://local/api/stories"));
  const expiredJson = await json<{ groups?: Array<{ stories: Array<{ id: string }> }> }>(expired);
  const remaining = (expiredJson.groups || []).flatMap((group) => group.stories);
  assert(!remaining.some((story) => story.id === imageJson.story!.id), "expired stories should be filtered out");
  assert(remaining.some((story) => story.id === textJson.story!.id), "unexpired stories should remain after cleanup");

  const removed = await deleteRoute.DELETE(
    new Request(`http://local/api/stories/${signalJson.story!.id}`, { method: "DELETE", headers: { cookie: ownerCookie } }),
    { params: Promise.resolve({ id: signalJson.story!.id }) },
  );
  assert(removed.ok, "author should delete their own story");
  const afterDelete = await stories.GET(new Request("http://local/api/stories"));
  const afterDeleteJson = await json<{ groups?: Array<{ stories: Array<{ id: string }> }> }>(afterDelete);
  assert(
    !(afterDeleteJson.groups || []).some((group) => group.stories.some((story) => story.id === signalJson.story!.id)),
    "deleted stories should disappear",
  );

  console.log("test-stories: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
