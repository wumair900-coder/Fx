import { GET as getAnalyst } from "../src/app/api/analyst/route.ts";
import { GET as getDashboard } from "../src/app/api/dashboard/route.ts";
import { GET as getDerivatives } from "../src/app/api/derivatives/route.ts";
import { GET as getKlines } from "../src/app/api/klines/route.ts";
import { GET as getScanner } from "../src/app/api/scanner/route.ts";
import { GET as getWhales } from "../src/app/api/whales/route.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function read(res: Response) {
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function main() {
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";

  const klines = await read(await getKlines(new Request("http://local/api/klines?symbol=BTC_USDT&tf=1m")));
  if (klines.status === 200) {
    const candles = klines.json.candles as Array<{ close: number }>;
    assert(Array.isArray(candles) && candles.length > 0, "1m klines should return MEXC candles");
    assert(candles.every((candle) => Number.isFinite(candle.close) && candle.close > 0), "kline closes must be real prices");
  } else {
    assert(klines.status === 503, `klines should fail closed, got ${klines.status}`);
    assert(!JSON.stringify(klines.json).includes("999999"), "failed kline route must not invent prices");
  }

  const scanner = await read(await getScanner());
  if (scanner.status === 200) {
    const payload = scanner.json.scanner as { stamp?: { kind?: string; source?: string }; pairsDetected?: number };
    assert(payload?.stamp?.kind === "exchange", "scanner route must label exchange data");
    assert(String(payload?.stamp?.source || "").includes("MEXC"), "scanner route must name MEXC");
    assert((payload?.pairsDetected ?? 0) > 0, "scanner should detect live perpetuals");
  } else {
    assert(scanner.status === 503 && scanner.json.scanner == null, "scanner failure must not invent a tape");
  }

  const whales = await read(await getWhales());
  if (whales.status === 200) {
    const payload = whales.json.whales as { alerts?: Array<{ stamp?: { kind?: string } }> };
    assert(Array.isArray(payload?.alerts), "whale route should return an alerts array");
    for (const alert of payload.alerts ?? []) {
      assert(alert.stamp?.kind === "exchange" || alert.stamp?.kind === "inferred", "every whale alert needs a data badge");
    }
  } else {
    assert(whales.json.whales == null, "whale failure must not invent alerts");
  }

  const derivatives = await read(await getDerivatives());
  if (derivatives.status === 200) {
    const payload = derivatives.json.derivatives as { rows?: Array<{ holdVol?: number; liquidationZones?: unknown[] }>; oiStamp?: { kind?: string } };
    assert(payload?.oiStamp?.kind === "exchange", "open interest must be labeled exchange data");
    assert((payload?.rows?.length ?? 0) > 0, "derivatives route should return rows");
    assert((payload?.rows?.[0]?.liquidationZones?.length ?? 0) > 0, "estimated liquidation zones should be present");
  } else {
    assert(derivatives.json.derivatives == null, "derivatives failure must not invent OI");
  }

  const analyst = await read(await getAnalyst());
  if (analyst.status === 200) {
    const payload = analyst.json.analyst as { stamp?: { kind?: string }; bullishScenario?: string };
    assert(payload?.stamp?.kind === "exchange", "analyst route must label its MEXC source");
    assert(!/guaranteed profit/i.test(String(payload?.bullishScenario || "")), "analyst must not promise profit");
  } else {
    assert(analyst.json.analyst == null, "analyst failure must not invent a report");
  }

  const dashboard = await read(await getDashboard());
  if (dashboard.status === 200) {
    const payload = dashboard.json.dashboard as { stamp?: { kind?: string }; btcPrice?: number | null };
    assert(payload?.stamp?.kind === "exchange", "dashboard must label exchange data");
    if (payload?.btcPrice != null) assert(payload.btcPrice > 0, "BTC price must be a real positive print");
  } else {
    assert(dashboard.json.dashboard == null, "dashboard failure must not invent prices");
  }

  console.log("test-api-routes: ok", {
    klines: klines.status,
    scanner: scanner.status,
    whales: whales.status,
    derivatives: derivatives.status,
    analyst: analyst.status,
    dashboard: dashboard.status,
  });
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
