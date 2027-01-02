import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Signal } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function cookieHeader(response: Response) {
  return (response.headers.get("set-cookie") || "").split(";")[0];
}

function fakeSignal(overrides: Partial<Signal> & Pick<Signal, "id" | "symbol">): Signal {
  const entry = overrides.entry ?? 100;
  return {
    displayName: overrides.symbol,
    direction: "LONG",
    timeframe: "1h",
    entry,
    entryLow: entry,
    entryHigh: entry,
    tp1: 102,
    tp2: 104,
    tp3: 106,
    sl: 98,
    tp1Pct: 2,
    tp2Pct: 4,
    tp3Pct: 6,
    slPct: 2,
    rr: 2,
    confidence: overrides.confidence ?? 80,
    leverage: 20,
    leverageMin: 20,
    leverageMax: 20,
    reasons: ["test"],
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
    lastPrice: entry,
    currentPrice: entry,
    fundingRate: 0,
    change24h: 0,
    priceScale: 2,
    timestamp: new Date().toISOString(),
    candleTime: overrides.candleTime ?? Math.floor(Date.now() / 1000),
    source: "live",
    status: "ACTIVE",
    score: overrides.score ?? overrides.confidence ?? 80,
    ...overrides,
  };
}

async function main() {
  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-limits-"));
  process.env.PAYMENT_SANDBOX = "1";
  process.env.SANDBOX_PAYMENT_SECRET = "sandbox-test-secret";
  process.env.SESSION_SECRET = "session-test-secret";

  const { persistSignals, listResultSections, listHistory } = await import("../src/lib/store.ts");
  const { sql } = await import("../src/lib/db.ts");
  const { classifyFinalResult } = await import("../src/lib/resultSections.ts");
  const { validateWithdrawAddress, isTronAddress, toChecksumAddress } = await import("../src/lib/cryptoAddress.ts");
  const { signSandboxPayload } = await import("../src/lib/payments.ts");
  const signup = await import("../src/app/api/auth/signup/route.ts");
  const daily = await import("../src/app/api/signals/daily/route.ts");
  const checkout = await import("../src/app/api/subscriptions/checkout/route.ts");
  const confirm = await import("../src/app/api/payments/sandbox/confirm/route.ts");
  const webhook = await import("../src/app/api/payments/webhook/route.ts");
  const walletRoute = await import("../src/app/api/wallet/route.ts");
  const withdrawRoute = await import("../src/app/api/wallet/withdraw/route.ts");
  const membership = await import("../src/app/api/subscriptions/route.ts");

  assert(classifyFinalResult({ status: "TP1_HIT", tp1HitAt: "2026-01-01T00:00:00.000Z" }) === "TP1", "TP1 classification failed");
  assert(classifyFinalResult({ status: "SL_HIT", tp1HitAt: "2026-01-01T00:00:00.000Z", slHitAt: "2026-01-01T01:00:00.000Z" }) === "TP1", "TP then SL should stay TP1");
  assert(classifyFinalResult({ status: "SL_HIT", slHitAt: "2026-01-01T00:00:00.000Z" }) === "SL", "SL-only classification failed");
  assert(classifyFinalResult({ status: "TP3_HIT", tp1HitAt: "a", tp2HitAt: "b", tp3HitAt: "c" }) === "TP3", "TP3 classification failed");

  const batch = Array.from({ length: 30 }, (_, i) =>
    fakeSignal({
      id: `CAP${i}_USDT-1h-LONG`,
      symbol: `CAP${i}_USDT`,
      confidence: 90 - i,
      score: 90 - i,
      candleTime: 1_800_000_000 + i,
    }),
  );
  const saved = await persistSignals(batch, "daily");
  assert(saved.length === 25, `daily cap should keep 25 strongest, got ${saved.length}`);
  assert(saved[0]?.symbol === "CAP0_USDT", "strongest signal was not kept");
  const again = await persistSignals([fakeSignal({ id: "CAP0_USDT-1h-LONG-2", symbol: "CAP0_USDT", candleTime: 1_800_000_100 })], "daily");
  assert(again.length === 0, "same coin was issued twice inside 24h");

  await sql(`update signals set status = 'TP1_HIT', tp1_hit_at = now(), final_result = 'TP1' where symbol = 'CAP1_USDT'`);
  await sql(`update signals set status = 'TP2_HIT', tp1_hit_at = now(), tp2_hit_at = now(), final_result = 'TP2' where symbol = 'CAP2_USDT'`);
  await sql(`update signals set status = 'TP3_HIT', tp1_hit_at = now(), tp2_hit_at = now(), tp3_hit_at = now(), final_result = 'TP3' where symbol = 'CAP3_USDT'`);
  await sql(`update signals set status = 'SL_HIT', sl_hit_at = now(), final_result = 'SL' where symbol = 'CAP4_USDT'`);
  const sections = await listResultSections();
  assert(sections.counts.TP1 >= 1 && sections.counts.TP2 >= 1 && sections.counts.TP3 >= 1 && sections.counts.SL >= 1, "result sections missing classified rows");
  const history = await listHistory();
  assert(history.signals.length >= 25, "permanent history dropped saved signals");
  const stored = await sql<{ symbol: string; entry: number; tp1: number; sl: number; created_at: string; final_result: string }>(
    `select symbol, entry, tp1, sl, created_at, final_result from signals where symbol = 'CAP4_USDT'`,
  );
  assert(stored[0]?.symbol && stored[0].entry && stored[0].tp1 && stored[0].sl && stored[0].created_at && stored[0].final_result === "SL", "history row missing required fields");

  const ownerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "owner-wallet@umair.fx", password: "owner-pass-1", name: "Owner" }),
    }),
  );
  const ownerCookie = cookieHeader(ownerRes);
  const viewerRes = await signup.POST(
    new Request("http://local/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "buyer@umair.fx", password: "buyer-pass-1", name: "Buyer" }),
    }),
  );
  const viewerCookie = cookieHeader(viewerRes);

  const gated = await daily.GET(new Request("http://local/api/signals/daily?tf=1h", { headers: { cookie: viewerCookie } }));
  assert(gated.status === 402, `unpaid user should be blocked from signals, got ${gated.status}`);

  const started = await checkout.POST(
    new Request("http://local/api/subscriptions/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ tier: "premium" }),
    }),
  );
  const startedJson = (await started.json()) as { orderId?: string; sandbox?: boolean };
  assert(started.ok && startedJson.orderId && startedJson.sandbox, "sandbox checkout failed");

  const unpaidWallet = await walletRoute.GET(new Request("http://local/api/wallet", { headers: { cookie: viewerCookie } }));
  assert(unpaidWallet.status === 403, "non-owner wallet access should be 403");

  const confirmed = await confirm.POST(
    new Request("http://local/api/payments/sandbox/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ orderId: startedJson.orderId }),
    }),
  );
  assert(confirmed.ok, "sandbox confirm failed");
  const confirmedAgain = await confirm.POST(
    new Request("http://local/api/payments/sandbox/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: viewerCookie },
      body: JSON.stringify({ orderId: startedJson.orderId }),
    }),
  );
  const againJson = (await confirmedAgain.json()) as { alreadyProcessed?: boolean };
  assert(confirmedAgain.ok && againJson.alreadyProcessed, "payment credit was not idempotent");

  const paidMember = await membership.GET(new Request("http://local/api/subscriptions", { headers: { cookie: viewerCookie } }));
  const paidJson = (await paidMember.json()) as { membership?: { currentTier?: string } };
  assert(paidJson.membership?.currentTier === "premium", "confirmed payment did not activate premium");

  const payload = { payment_id: "sandbox-dup", payment_status: "finished", order_id: startedJson.orderId, price_amount: 29 };
  const signed = await webhook.POST(
    new Request("http://local/api/payments/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-sandbox-sig": signSandboxPayload(payload) },
      body: JSON.stringify(payload),
    }),
  );
  assert(signed.ok, "signed sandbox webhook failed");
  const badSig = await webhook.POST(
    new Request("http://local/api/payments/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-sandbox-sig": "deadbeef" },
      body: JSON.stringify({ ...payload, payment_id: "sandbox-bad" }),
    }),
  );
  assert(badSig.status === 401, "invalid webhook signature was accepted");

  const walletRes = await walletRoute.GET(new Request("http://local/api/wallet", { headers: { cookie: ownerCookie } }));
  const walletJson = (await walletRes.json()) as { wallet?: { balance?: number; ledger?: unknown[] } };
  assert(walletRes.ok && (walletJson.wallet?.balance ?? 0) >= 29, "wallet was not credited in USDT");
  assert((walletJson.wallet?.ledger?.length ?? 0) >= 1, "wallet history missing payment");

  const badAddr = validateWithdrawAddress("TRC20", "TInvalidAddress");
  assert(!badAddr.ok, "invalid TRC20 address was accepted");
  assert(isTronAddress("TJRabPrwbZy45sbavfcjinPJC18kjpRTv8"), "known TRC20 address failed checksum");
  const checksum = toChecksumAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed");
  assert(checksum === "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", `EIP-55 checksum mismatch: ${checksum}`);

  const preview = await withdrawRoute.POST(
    new Request("http://local/api/wallet/withdraw", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({
        amountUsdt: 5,
        network: "TRC20",
        address: "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8",
        confirm: false,
      }),
    }),
  );
  assert(preview.ok, "withdrawal preview failed");
  const withdrawn = await withdrawRoute.POST(
    new Request("http://local/api/wallet/withdraw", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({
        amountUsdt: 5,
        network: "TRC20",
        address: "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8",
        confirm: true,
      }),
    }),
  );
  const withdrawnJson = (await withdrawn.json()) as { wallet?: { balance?: number; withdrawals?: Array<{ status: string; txId: string | null }> } };
  assert(withdrawn.ok, `sandbox withdrawal failed: ${JSON.stringify(withdrawnJson)}`);
  assert((withdrawnJson.wallet?.withdrawals?.[0]?.txId || "").startsWith("sandbox_tx_"), "withdrawal tx id missing");

  const over = await withdrawRoute.POST(
    new Request("http://local/api/wallet/withdraw", {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: ownerCookie },
      body: JSON.stringify({
        amountUsdt: 10_000,
        network: "TRC20",
        address: "TJRabPrwbZy45sbavfcjinPJC18kjpRTv8",
        confirm: false,
      }),
    }),
  );
  assert(over.status === 400, "over-balance withdrawal was allowed");

  console.log("test-limits-wallet: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
