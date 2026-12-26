import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Signal } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cookieHeader(response: Response) {
  const raw = response.headers.get("set-cookie") || "";
  return raw.split(";")[0];
}

function fakeSignal(): Signal {
  return {
    id: "AUTH_USDT-1h-LONG-test",
    symbol: "AUTH_USDT",
    displayName: "AUTH_USDT",
    direction: "LONG",
    timeframe: "1h",
    entry: 100,
    entryLow: 100,
    entryHigh: 100,
    tp1: 102,
    tp2: 102,
    tp3: 102,
    sl: 98,
    tp1Pct: 2,
    tp2Pct: 2,
    tp3Pct: 2,
    slPct: 2,
    rr: 2,
    confidence: 80,
    leverage: 20,
    leverageMin: 20,
    leverageMax: 20,
    reasons: ["auth-test"],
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
  };
}

async function main() {
  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-auth-"));

  const { persistSignals } = await import("../src/lib/store.ts");
  const { sql } = await import("../src/lib/db.ts");
  const { runMonitorCycle, setPriceFeed } = await import("../src/lib/tracker.ts");
  const signup = await import("../src/app/api/auth/signup/route.ts");
  const login = await import("../src/app/api/auth/login/route.ts");
  const logout = await import("../src/app/api/auth/logout/route.ts");
  const me = await import("../src/app/api/auth/me/route.ts");
  const settings = await import("../src/app/api/settings/route.ts");
  const signalRoute = await import("../src/app/api/signals/[id]/route.ts");

  const signal = fakeSignal();
  await persistSignals([signal], "manual");
  const before = await sql<{ owner_user_id: string | null }>(`select owner_user_id from signals where id = $1`, [signal.id]);
  assert(before[0] && before[0].owner_user_id == null, "existing signal should start unowned");

  const ownerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner@umair.fx", password: "owner-pass-1", name: "Umair" }),
    }),
  );
  const ownerJson = (await ownerRes.json()) as { user?: { id: string; role: string; name: string }; error?: string };
  assert(ownerRes.ok && ownerJson.user?.role === "owner", `first signup should be owner: ${ownerJson.error || ownerJson.user?.role}`);
  const ownerCookie = cookieHeader(ownerRes);
  assert(ownerCookie.startsWith("umair_fx_session="), "signup should set a session cookie");

  const linked = await sql<{ owner_user_id: string | null }>(`select owner_user_id from signals where id = $1`, [signal.id]);
  assert(linked[0]?.owner_user_id === ownerJson.user?.id, "owner signup should link existing saved signals");
  const historyLinked = await sql<{ owner_user_id: string | null }>(`select owner_user_id from signal_history where id = $1`, [signal.id]);
  assert(historyLinked[0]?.owner_user_id === ownerJson.user?.id, "owner signup should link signal history");

  const viewerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "viewer@umair.fx", password: "viewer-pass-1", name: "Viewer" }),
    }),
  );
  const viewerJson = (await viewerRes.json()) as { user?: { role: string }; error?: string };
  assert(viewerRes.ok && viewerJson.user?.role === "viewer", `second signup should be viewer: ${viewerJson.error || viewerJson.user?.role}`);
  const viewerCookie = cookieHeader(viewerRes);

  const badLogin = await login.POST(
    new Request("http://local/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner@umair.fx", password: "wrong-password" }),
    }),
  );
  const badJson = (await badLogin.json()) as { error?: string };
  assert(badLogin.status === 401 && badJson.error, "invalid credentials should return a real error");

  const viewerSettings = await settings.PATCH(
    new Request("http://local/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ defaultFeePct: 0.2 }),
    }),
  );
  assert(viewerSettings.status === 403, `viewer settings should be 403, got ${viewerSettings.status}`);

  const viewerDelete = await signalRoute.DELETE(
    new Request(`http://local/api/signals/${signal.id}`, { method: "DELETE", headers: { cookie: viewerCookie } }),
    { params: Promise.resolve({ id: signal.id }) },
  );
  assert(viewerDelete.status === 403, `viewer delete should be 403, got ${viewerDelete.status}`);

  const anonDelete = await signalRoute.DELETE(
    new Request(`http://local/api/signals/${signal.id}`, { method: "DELETE" }),
    { params: Promise.resolve({ id: signal.id }) },
  );
  assert(anonDelete.status === 401, `signed-out delete should be 401, got ${anonDelete.status}`);

  const ownerSettings = await settings.PATCH(
    new Request("http://local/api/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({ defaultLeverage: 15, defaultFeePct: 0.2 }),
    }),
  );
  const ownerSettingsJson = (await ownerSettings.json()) as { settings?: { defaultLeverage: number; defaultFeePct: number }; error?: string };
  assert(ownerSettings.ok && ownerSettingsJson.settings?.defaultLeverage === 15, `owner settings failed: ${ownerSettingsJson.error}`);

  setPriceFeed({
    async getQuotes() {
      return new Map([["AUTH_USDT", { lastPrice: 102, markPrice: 102 }]]);
    },
    async getCandles() {
      return [];
    },
  });
  await runMonitorCycle();
  const tracked = await sql<{ status: string }>(`select status from signals where id = $1`, [signal.id]);
  assert(tracked[0]?.status === "TP3_HIT", `tracking without a session should still mark TP, got ${tracked[0]?.status}`);

  const ownerDelete = await signalRoute.DELETE(
    new Request(`http://local/api/signals/${signal.id}`, { method: "DELETE", headers: { cookie: ownerCookie } }),
    { params: Promise.resolve({ id: signal.id }) },
  );
  assert(ownerDelete.ok, `owner delete failed with ${ownerDelete.status}`);
  const gone = await sql<{ id: string }>(`select id from signals where id = $1`, [signal.id]);
  assert(!gone.length, "owner delete should remove the signal");

  const logoutRes = await logout.POST(
    new Request("http://local/api/auth/logout", { method: "POST", headers: { cookie: ownerCookie } }),
  );
  assert(logoutRes.ok, "logout should succeed");
  const cleared = logoutRes.headers.get("set-cookie") || "";
  assert(cleared.includes("Max-Age=0"), "logout should clear the session cookie");

  const meAfter = await me.GET(new Request("http://local/api/auth/me", { headers: { cookie: ownerCookie } }));
  const meJson = (await meAfter.json()) as { user?: unknown };
  assert(meJson.user == null, "signed-out session should no longer resolve");

  console.log("test-auth: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
