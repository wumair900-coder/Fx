import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Signal } from "../src/lib/types.ts";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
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
    confidence: 80,
    leverage: 20,
    leverageMin: 20,
    leverageMax: 20,
    reasons: ["phase2"],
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
    ...overrides,
  };
}

async function main() {
  process.env.DATABASE_URL = "";
  process.env.UMAIR_FX_DISABLE_TRACKER = "1";
  process.env.UMAIR_FX_PGLITE_DIR = await mkdtemp(path.join(tmpdir(), "umair-fx-phase2-"));

  const {
    clampLeverage,
    leverageSnapshot,
    positionSize,
    riskPercentage,
    riskToReward,
    stopLossFromRisk,
    takeProfitFromRr,
    LEVERAGE_RISK_WARNING,
  } = await import("../src/lib/risk.ts");
  const { formatDuration, tradeDurationMs } = await import("../src/lib/format.ts");
  const { persistSignals } = await import("../src/lib/store.ts");
  const { sql } = await import("../src/lib/db.ts");
  const { getGuardrailStatus, updateRiskGuardrails } = await import("../src/lib/guardrails.ts");
  const { createJournalEntry, deleteJournalEntry, listJournal, updateJournalEntry } = await import("../src/lib/journal.ts");
  const { loadPerformanceReport } = await import("../src/lib/performance.ts");
  const { getNotificationPrefs, saveNotificationPrefs } = await import("../src/lib/alerts.ts");
  const { getTelegramPublicSettings, saveTelegramSettings, telegramPayloadHasSecret, validateTelegramChatId, validateTelegramToken } =
    await import("../src/lib/telegram.ts");
  const { GET: getTelegram } = await import("../src/app/api/telegram/route.ts");
  const { createUser, createSession } = await import("../src/lib/auth.ts");

  assert(clampLeverage(20) === 20, "default leverage should stay 20");
  assert(clampLeverage(0) === 1, "leverage below 1 should clamp to 1");
  assert(clampLeverage(50) === 20, "leverage above 20 should clamp to 20");
  const snap = leverageSnapshot({ direction: "LONG", entry: 100, leverage: 20, qty: 2, target: 102 });
  assert(snap.leverage === 20, "snapshot leverage");
  assert(Math.abs(snap.margin - 10) < 1e-8, `margin should be notional/leverage, got ${snap.margin}`);
  assert(snap.liquidationPrice < 100, "LONG liquidation must sit below entry");
  assert(snap.warning === LEVERAGE_RISK_WARNING, "20x warning text missing");
  assert(riskPercentage(1000, 10) === 1, "risk percent calculator");
  const sized = positionSize({ equity: 1000, riskPct: 1, entry: 100, sl: 98, leverage: 20 });
  assert(Math.abs(sized.qty - 5) < 1e-8, `position size qty, got ${sized.qty}`);
  assert(Math.abs(sized.margin - 25) < 1e-8, `position margin, got ${sized.margin}`);
  const stop = stopLossFromRisk({ entry: 100, direction: "LONG", riskAmount: 10, qty: 5 });
  assert(Math.abs(stop.sl - 98) < 1e-8, `stop-loss calculator, got ${stop.sl}`);
  const take = takeProfitFromRr({ entry: 100, sl: 98, rr: 2, direction: "LONG" });
  assert(Math.abs(take.tp - 104) < 1e-8, `take-profit calculator, got ${take.tp}`);
  const rr = riskToReward({ entry: 100, sl: 98, tp: 104, direction: "LONG" });
  assert(rr.rr === 2, `R:R calculator, got ${rr.rr}`);

  const opened = "2026-12-01T00:00:00.000Z";
  const closed = "2026-12-01T02:15:00.000Z";
  assert(tradeDurationMs(opened, closed) === 2 * 3600000 + 15 * 60000, "duration ms");
  assert(formatDuration(2 * 3600000 + 15 * 60000) === "2h 15m", "duration label");

  const win = fakeSignal({
    id: "WIN_USDT-1h-LONG-p2",
    symbol: "WIN_USDT",
    timestamp: opened,
    candleTime: 1_700_000_001,
  });
  const loss = fakeSignal({
    id: "LOSS_USDT-4h-SHORT-p2",
    symbol: "LOSS_USDT",
    direction: "SHORT",
    timeframe: "4h",
    sl: 102,
    tp1: 98,
    tp2: 96,
    tp3: 94,
    timestamp: opened,
    candleTime: 1_700_000_002,
  });
  const cancelled = fakeSignal({
    id: "CXL_USDT-15m-LONG-p2",
    symbol: "CXL_USDT",
    timeframe: "15m",
    timestamp: opened,
    candleTime: 1_700_000_003,
  });
  await persistSignals([win, loss, cancelled], "manual");
  await sql(
    `update signals set status = 'TP3_HIT', closed_at = $2, close_price = 106, exit_price = 106, leveraged_pnl = 36, pnl_percent = 6, tp1_hit_at = $2, tp2_hit_at = $2, tp3_hit_at = $2 where id = $1`,
    [win.id, closed],
  );
  await sql(
    `update signals set status = 'SL_HIT', closed_at = $2, close_price = 102, exit_price = 102, leveraged_pnl = -44, pnl_percent = -2, sl_hit_at = $2 where id = $1`,
    [loss.id, closed],
  );
  await sql(`update signals set status = 'CANCELLED', closed_at = $2, close_reason = 'cancelled' where id = $1`, [cancelled.id, closed]);

  const report = await loadPerformanceReport(0);
  assert(report.totalSignals >= 3, "performance total from DB");
  assert(report.tp3Hits >= 1 && report.tpHits >= 1, "TP hits from DB");
  assert(report.slHits >= 1, "SL hits from DB");
  assert(report.cancelled >= 1, "cancelled signals from DB");
  assert(report.byCoin.some((row) => row.key === "WIN_USDT" && row.wins >= 1), "performance by coin");
  assert(report.byTimeframe.some((row) => row.key === "4h" && row.losses >= 1), "performance by timeframe");
  assert(report.daily.some((row) => row.period === "2026-12-01"), "daily stats");
  assert(report.weekly.length >= 1, "weekly stats");
  assert(report.monthly.some((row) => row.period === "2026-12"), "monthly stats");
  const winTrade = report.trades.find((trade) => trade.id === win.id);
  assert(winTrade?.createdAt === opened || winTrade?.createdAt.startsWith("2026-12-01T00:00:00"), "immutable created_at");
  assert(winTrade?.closedAt?.startsWith("2026-12-01T02:15:00"), "immutable closed_at");
  assert(winTrade?.durationLabel === "2h 15m", `trade duration, got ${winTrade?.durationLabel}`);
  assert(winTrade?.finalResult === "WIN", "WIN result");
  const lossTrade = report.trades.find((trade) => trade.id === loss.id);
  assert(lossTrade?.finalResult === "LOSS", "LOSS result");
  const cxlTrade = report.trades.find((trade) => trade.id === cancelled.id);
  assert(cxlTrade?.finalResult === "CANCELLED", "CANCELLED result");

  const savedGuards = await updateRiskGuardrails({ maxDailyLossPct: 8, maxOpenTrades: 3 });
  assert(savedGuards.maxDailyLossPct === 8 && savedGuards.maxOpenTrades === 3, "guardrails persist");
  const status = await getGuardrailStatus();
  assert(status.maxDailyLossPct === 8 && status.maxOpenTrades === 3, "guardrail status reads saved settings");
  assert(Number.isFinite(status.openTrades) && Number.isFinite(status.todayLossPct), "guardrail status uses DB counts");

  const user = await createUser({ email: "phase2@example.com", password: "password12", name: "Phase Two" });
  const created = await createJournalEntry(user.id, {
    pair: "BTC_USDT",
    side: "LONG",
    entryPrice: 100,
    exitPrice: 104,
    tags: "breakout, journal",
    lessons: "Waited for close",
    notes: "Paper note",
  });
  assert(created.createdAt.endsWith("Z"), "journal timestamp is UTC");
  const listed = await listJournal(user.id);
  assert(listed.some((entry) => entry.id === created.id), "journal list");
  const updated = await updateJournalEntry(user.id, created.id, {
    pair: "ETH_USDT",
    side: "SHORT",
    entryPrice: 200,
    exitPrice: 190,
    tags: ["journal"],
    lessons: "Cut risk",
    notes: "Edited",
  });
  assert(updated.pair === "ETH_USDT" && updated.side === "SHORT", "journal edit");
  assert(updated.createdAt === created.createdAt, "journal created_at stays immutable");
  await deleteJournalEntry(user.id, created.id);
  const afterDelete = await listJournal(user.id);
  assert(!afterDelete.some((entry) => entry.id === created.id), "journal delete");

  const prefs = await saveNotificationPrefs(user.id, { newLong: false, browserPush: true, funding: true });
  assert(prefs.newLong === false && prefs.browserPush === true, "notification prefs persist");
  const loadedPrefs = await getNotificationPrefs(user.id);
  assert(loadedPrefs.newLong === false && loadedPrefs.funding === true, "notification prefs reload");

  let tokenError = false;
  try {
    validateTelegramToken("not-a-token");
  } catch {
    tokenError = true;
  }
  assert(tokenError, "invalid telegram token rejected");
  validateTelegramToken("123456789:AAHxxxxxxxxxxxxxxxxxxxx");
  validateTelegramChatId("123456789");
  let chatError = false;
  try {
    validateTelegramChatId("bad id");
  } catch {
    chatError = true;
  }
  assert(chatError, "invalid chat id rejected");

  const secretToken = "123456789:AAHxxxxxxxxxxxxxxxxxxxx";
  await saveTelegramSettings({ botToken: secretToken, chatId: "123456789", enabled: true });
  const publicSettings = await getTelegramPublicSettings();
  assert(publicSettings.configured === true, "telegram token stored");
  assert(!JSON.stringify(publicSettings).includes(secretToken), "public telegram settings leaked the token");
  assert(telegramPayloadHasSecret({ token: secretToken }) === true, "secret detector");

  const session = await createSession(user.id);
  const ownerRes = await getTelegram(
    new Request("http://local/api/telegram", {
      headers: { cookie: `umair_fx_session=${session}` },
    }),
  );
  const ownerJson = (await ownerRes.json()) as { settings?: { configured?: boolean }; error?: string };
  if (user.role === "owner") {
    assert(ownerRes.status === 200, `owner telegram GET ${ownerRes.status} ${ownerJson.error || ""}`);
    assert(!JSON.stringify(ownerJson).includes(secretToken), "telegram API returned the bot token");
  } else {
    assert(ownerRes.status === 403, "non-owner telegram GET must be forbidden");
  }

  const stored = await sql<{ value: string }>(`select value from app_settings where key = 'telegram_bot_token_enc'`);
  assert(stored[0]?.value && !stored[0].value.includes(secretToken), "telegram token must be encrypted at rest");

  console.log("test-phase2: ok");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
