import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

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

async function main() {
  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-phase3-"));
  delete process.env.STRIPE_SECRET_KEY;
  delete process.env.CRYPTO_PAYMENT_KEY;
  delete process.env.NOWPAYMENTS_API_KEY;
  delete process.env.NOWPAYMENTS_IPN_SECRET;
  delete process.env.PAYMENT_SANDBOX;

  const { persistSignals } = await import("../src/lib/store.ts");
  const { sql } = await import("../src/lib/db.ts");
  const signup = await import("../src/app/api/auth/signup/route.ts");
  const stories = await import("../src/app/api/stories/route.ts");
  const likeRoute = await import("../src/app/api/stories/[id]/like/route.ts");
  const repliesRoute = await import("../src/app/api/stories/[id]/replies/route.ts");
  const roomsRoute = await import("../src/app/api/chat/rooms/route.ts");
  const messagesRoute = await import("../src/app/api/chat/messages/route.ts");
  const reportRoute = await import("../src/app/api/chat/report/route.ts");
  const blockRoute = await import("../src/app/api/chat/block/route.ts");
  const membershipRoute = await import("../src/app/api/subscriptions/route.ts");
  const checkoutRoute = await import("../src/app/api/subscriptions/checkout/route.ts");
  const premiumRoute = await import("../src/app/api/signals/premium/route.ts");
  const adminOverview = await import("../src/app/api/admin/overview/route.ts");
  const adminStories = await import("../src/app/api/admin/stories/route.ts");
  const adminUsers = await import("../src/app/api/admin/users/route.ts");
  const adminSignals = await import("../src/app/api/admin/signals/route.ts");
  const adminChat = await import("../src/app/api/admin/chat/route.ts");
  const adminSubs = await import("../src/app/api/admin/subscriptions/route.ts");

  const ownerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner@umair.fx", password: "owner-pass-1", name: "Umair" }),
    }),
  );
  const ownerJson = await json<{ user?: { id: string; role: string } }>(ownerRes);
  assert(ownerRes.ok && ownerJson.user?.role === "owner", "first signup should be owner");
  const ownerCookie = cookieHeader(ownerRes);

  const viewerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "viewer@umair.fx", password: "viewer-pass-1", name: "Viewer" }),
    }),
  );
  const viewerJson = await json<{ user?: { id: string; role: string } }>(viewerRes);
  assert(viewerRes.ok && viewerJson.user?.id, "viewer signup failed");
  const viewerCookie = cookieHeader(viewerRes);

  const otherRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "other@umair.fx", password: "other-pass-1", name: "Other" }),
    }),
  );
  const otherJson = await json<{ user?: { id: string } }>(otherRes);
  const otherCookie = cookieHeader(otherRes);

  const posted = await stories.POST(
    new Request("http://local/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ kind: "text", body: "BTC looking constructive on the 1h." }),
    }),
  );
  const postedJson = await json<{ story?: { id: string; status: string; expiresAt: string; createdAt: string }; error?: string }>(posted);
  assert(posted.ok && postedJson.story?.id, `story post failed: ${postedJson.error}`);
  const ttl = new Date(postedJson.story!.expiresAt).getTime() - new Date(postedJson.story!.createdAt).getTime();
  assert(Math.abs(ttl - 24 * 60 * 60 * 1000) < 2000, `story expiry should be 24h, got ${ttl}`);
  assert(postedJson.story?.status === "pending", "viewer stories should wait for moderation");

  const hidden = await stories.GET(new Request("http://local/api/stories", { headers: { cookie: otherCookie } }));
  const hiddenJson = await json<{ groups?: Array<{ stories: Array<{ id: string }> }> }>(hidden);
  assert(
    !(hiddenJson.groups || []).some((group) => group.stories.some((story) => story.id === postedJson.story!.id)),
    "pending stories should stay hidden from other users",
  );

  const approve = await adminStories.PATCH(
    new Request("http://local/api/admin/stories", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ storyId: postedJson.story!.id, action: "approve" }),
    }),
  );
  assert(approve.ok, "owner should approve stories");

  const visible = await stories.GET(new Request("http://local/api/stories", { headers: { cookie: otherCookie } }));
  const visibleJson = await json<{ groups?: Array<{ stories: Array<{ id: string }> }> }>(visible);
  assert(
    (visibleJson.groups || []).some((group) => group.stories.some((story) => story.id === postedJson.story!.id)),
    "approved unexpired stories should be visible",
  );

  const liked = await likeRoute.POST(
    new Request(`http://local/api/stories/${postedJson.story!.id}/like`, { method: "POST", headers: { cookie: otherCookie } }),
    { params: Promise.resolve({ id: postedJson.story!.id }) },
  );
  const likedJson = await json<{ likeCount?: number }>(liked);
  assert(liked.ok && likedJson.likeCount === 1, "like should persist");

  const replied = await repliesRoute.POST(
    new Request(`http://local/api/stories/${postedJson.story!.id}/replies`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: otherCookie },
      body: JSON.stringify({ body: "Watching the same setup." }),
    }),
    { params: Promise.resolve({ id: postedJson.story!.id }) },
  );
  assert(replied.ok, "reply should persist");
  const replies = await repliesRoute.GET(
    new Request(`http://local/api/stories/${postedJson.story!.id}/replies`, { headers: { cookie: viewerCookie } }),
    { params: Promise.resolve({ id: postedJson.story!.id }) },
  );
  const repliesJson = await json<{ replies?: Array<{ body: string }> }>(replies);
  assert(repliesJson.replies?.some((reply) => reply.body.includes("same setup")), "reply should be listed");

  await sql(`update stories set expires_at = now() - interval '1 minute' where id = $1`, [postedJson.story!.id]);
  const expired = await stories.GET(new Request("http://local/api/stories"));
  const expiredJson = await json<{ groups?: Array<{ stories: Array<{ id: string }> }> }>(expired);
  assert(
    !(expiredJson.groups || []).some((group) => group.stories.some((story) => story.id === postedJson.story!.id)),
    "expired stories should be filtered out",
  );

  const pendingAgain = await stories.POST(
    new Request("http://local/api/stories", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ kind: "text", body: "Remove me" }),
    }),
  );
  const pendingJson = await json<{ story?: { id: string } }>(pendingAgain);
  const removed = await adminStories.PATCH(
    new Request("http://local/api/admin/stories", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ storyId: pendingJson.story!.id, action: "remove" }),
    }),
  );
  assert(removed.ok, "admin should remove stories");

  const rooms = await roomsRoute.GET();
  const roomsJson = await json<{ rooms?: Array<{ id: string }> }>(rooms);
  for (const id of ["GENERAL", "BTC_USDT", "ETH_USDT", "SOL_USDT", "LONG", "SHORT"]) {
    assert(roomsJson.rooms?.some((room) => room.id === id), `missing room ${id}`);
  }

  const general = await messagesRoute.POST(
    new Request("http://local/api/chat/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ roomId: "GENERAL", body: "Hello desk" }),
    }),
  );
  const generalJson = await json<{ message?: { id: string }; error?: string }>(general);
  assert(general.ok && generalJson.message?.id, `GENERAL chat failed: ${generalJson.error}`);

  const premiumRoom = await messagesRoute.GET(
    new Request("http://local/api/chat/messages?room=BTC_USDT", { headers: { cookie: viewerCookie } }),
  );
  assert(premiumRoom.status === 403, `free user should not open BTC_USDT, got ${premiumRoom.status}`);

  for (let i = 0; i < 8; i += 1) {
    const burst = await messagesRoute.POST(
      new Request("http://local/api/chat/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: otherCookie },
        body: JSON.stringify({ roomId: "GENERAL", body: `burst ${i}` }),
      }),
    );
    assert(burst.ok, `rate-limit warmup ${i} failed`);
  }
  const limited = await messagesRoute.POST(
    new Request("http://local/api/chat/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: otherCookie },
      body: JSON.stringify({ roomId: "GENERAL", body: "burst overflow" }),
    }),
  );
  assert(limited.status === 429, `rate limit should return 429, got ${limited.status}`);

  const reported = await reportRoute.POST(
    new Request("http://local/api/chat/report", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: otherCookie },
      body: JSON.stringify({ messageId: generalJson.message!.id, reason: "spam" }),
    }),
  );
  assert(reported.ok, "report should persist");

  const blocked = await blockRoute.POST(
    new Request("http://local/api/chat/block", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: otherCookie },
      body: JSON.stringify({ userId: viewerJson.user!.id }),
    }),
  );
  assert(blocked.ok, "block should persist");
  const afterBlock = await messagesRoute.GET(
    new Request("http://local/api/chat/messages?room=GENERAL", { headers: { cookie: otherCookie } }),
  );
  const afterBlockJson = await json<{ messages?: Array<{ id: string }> }>(afterBlock);
  assert(
    !(afterBlockJson.messages || []).some((message) => message.id === generalJson.message!.id),
    "blocked users' messages should be hidden",
  );

  const membership = await membershipRoute.GET(new Request("http://local/api/subscriptions", { headers: { cookie: viewerCookie } }));
  const membershipJson = await json<{ membership?: { currentTier?: string; payment?: { awaitingKeys?: boolean; message?: string } } }>(membership);
  assert(membershipJson.membership?.currentTier === "free", "new users start on Free");
  assert(membershipJson.membership?.payment?.awaitingKeys, "checkout should wait for payment keys");
  assert(/not configured|awaiting/i.test(membershipJson.membership?.payment?.message || ""), "payment scaffold must say keys are missing");

  const checkout = await checkoutRoute.POST(
    new Request("http://local/api/subscriptions/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ tier: "premium" }),
    }),
  );
  const checkoutJson = await json<{ charged?: boolean; error?: string }>(checkout);
  assert(checkout.status === 402 && checkoutJson.charged === false, "checkout must not fake a charge");

  const premiumDenied = await premiumRoute.GET(new Request("http://local/api/signals/premium", { headers: { cookie: viewerCookie } }));
  assert(premiumDenied.status === 403, `free premium feed should be 403, got ${premiumDenied.status}`);

  const assigned = await adminSubs.POST(
    new Request("http://local/api/admin/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ userId: viewerJson.user!.id, tier: "premium", days: 30 }),
    }),
  );
  assert(assigned.ok, "admin should assign premium");

  const premiumOk = await premiumRoute.GET(new Request("http://local/api/signals/premium", { headers: { cookie: viewerCookie } }));
  assert(premiumOk.ok, `premium user should access premium feed, got ${premiumOk.status}`);

  await sql(`update users set subscription_expires_at = now() - interval '1 hour' where id = $1`, [viewerJson.user!.id]);
  const expiredMember = await membershipRoute.GET(new Request("http://local/api/subscriptions", { headers: { cookie: viewerCookie } }));
  const expiredMemberJson = await json<{ membership?: { currentTier?: string } }>(expiredMember);
  assert(expiredMemberJson.membership?.currentTier === "free", "expired premium should fall back to Free");

  const viewerAdmin = await adminOverview.GET(new Request("http://local/api/admin/overview", { headers: { cookie: otherCookie } }));
  assert(viewerAdmin.status === 403, `non-admin overview should be 403, got ${viewerAdmin.status}`);
  const anonAdmin = await adminOverview.GET(new Request("http://local/api/admin/overview"));
  assert(anonAdmin.status === 401, `signed-out admin overview should be 401, got ${anonAdmin.status}`);
  const ownerAdmin = await adminOverview.GET(new Request("http://local/api/admin/overview", { headers: { cookie: ownerCookie } }));
  assert(ownerAdmin.ok, "owner should open admin overview");

  await persistSignals(
    [
      {
        id: "PHASE3_USDT-1h-LONG-test",
        symbol: "PHASE3_USDT",
        displayName: "PHASE3_USDT",
        direction: "LONG",
        timeframe: "1h",
        entry: 100,
        entryLow: 100,
        entryHigh: 100,
        tp1: 102,
        tp2: 104,
        tp3: 106,
        sl: 98,
        tp1Pct: 2,
        tp2Pct: 4,
        tp3Pct: 6,
        slPct: 2,
        rr: 2,
        confidence: 80,
        leverage: 20,
        leverageMin: 20,
        leverageMax: 20,
        reasons: ["phase3"],
        indicators: {
          ema9: 0,
          ema21: 0,
          ema50: 0,
          rsi14: 0,
          macd: 0,
          macdSignal: 0,
          macdHist: 0,
          atr14: 0,
          volumeRatio: 0,
        },
        lastPrice: 100,
        currentPrice: 100,
        fundingRate: 0,
        change24h: 0,
        priceScale: 2,
        timestamp: new Date().toISOString(),
        candleTime: Math.floor(Date.now() / 1000),
        source: "live",
        status: "ACTIVE",
      },
    ],
    "manual",
  );
  const cancelled = await adminSignals.PATCH(
    new Request("http://local/api/admin/signals", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ signalId: "PHASE3_USDT-1h-LONG-test", action: "cancel" }),
    }),
  );
  assert(cancelled.ok, "admin should cancel a signal");
  const kept = await sql<{ status: string; entry: number; tp1: number; sl: number; created_at: string }>(
    `select status, entry, tp1, sl, created_at from signals where id = $1`,
    ["PHASE3_USDT-1h-LONG-test"],
  );
  assert(kept[0]?.status === "CANCELLED", "cancelled signal should stay in the table");
  assert(Number(kept[0]?.entry) === 100 && Number(kept[0]?.tp1) === 102 && Number(kept[0]?.sl) === 98, "cancel must keep immutable levels");
  const history = await sql<{ id: string; status: string }>(`select id, status from signal_history where id = $1`, ["PHASE3_USDT-1h-LONG-test"]);
  assert(history[0]?.id, "cancel must keep signal history");

  const muted = await adminUsers.PATCH(
    new Request("http://local/api/admin/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ userId: otherJson.user!.id, muteMinutes: 30 }),
    }),
  );
  assert(muted.ok, "admin should mute a user");
  const mutedPost = await messagesRoute.POST(
    new Request("http://local/api/chat/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: otherCookie },
      body: JSON.stringify({ roomId: "GENERAL", body: "muted message" }),
    }),
  );
  assert(mutedPost.status === 403, `muted user should be blocked from posting, got ${mutedPost.status}`);

  const deleted = await adminChat.DELETE(
    new Request("http://local/api/admin/chat", {
      method: "DELETE",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ messageId: generalJson.message!.id }),
    }),
  );
  assert(deleted.ok, "admin should delete chat messages");

  console.log("test-phase3: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
