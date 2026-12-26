import { MONITOR_INTERVAL_MS } from "../config/trading";
import { runDailyBackupIfDue } from "./backup";
import { evaluateHits, canonicalStatus } from "./hits";
import { DEFAULT_FEE_PCT, resolveFeePct } from "../config/trading";
import { runScalpingScanIfDue } from "./market";
import { getMinuteKlines, getTickers } from "./mexc";
import { getAppSettings } from "./settings";
import {
  listOpenSignals,
  logEvent,
  updateSignalFromHit,
  writeTrackerLog,
  type SignalRow,
} from "./store";
import type { Candle } from "./types";

export type PriceQuote = {
  lastPrice: number;
  markPrice?: number | null;
};

export type PriceFeed = {
  getQuotes: (symbols: string[]) => Promise<Map<string, PriceQuote>>;
  getCandles: (symbol: string, sinceSec: number) => Promise<Array<Pick<Candle, "time" | "high" | "low" | "close">>>;
  feePct?: number;
};

const globalTracker = globalThis as unknown as {
  umairFxTrackerStarted?: boolean;
  umairFxTrackerTimer?: ReturnType<typeof setInterval>;
  umairFxMonitorLock?: boolean;
  umairFxPriceFeed?: PriceFeed | null;
};

export function setPriceFeed(feed: PriceFeed | null) {
  globalTracker.umairFxPriceFeed = feed;
}

async function liveFeed(): Promise<PriceFeed> {
  if (globalTracker.umairFxPriceFeed) return globalTracker.umairFxPriceFeed;
  return {
    async getQuotes(symbols) {
      const tickers = await getTickers();
      const wanted = new Set(symbols);
      const map = new Map<string, PriceQuote>();
      for (const ticker of tickers.data) {
        if (!wanted.has(ticker.symbol)) continue;
        map.set(ticker.symbol, {
          lastPrice: ticker.lastPrice,
          markPrice: ticker.fairPrice ?? ticker.indexPrice ?? null,
        });
      }
      return map;
    },
    async getCandles(symbol, sinceSec) {
      try {
        const klines = await getMinuteKlines(symbol, sinceSec);
        return klines.data;
      } catch (error) {
        console.error(`1m candle load failed for ${symbol}, retrying`, error);
        try {
          const klines = await getMinuteKlines(symbol, sinceSec);
          return klines.data;
        } catch (retryError) {
          console.error(`1m candle load failed again for ${symbol}; checking live price only`, retryError);
          return [];
        }
      }
    },
  };
}

export async function runMonitorCycle() {
  if (globalTracker.umairFxMonitorLock) {
    return { checked: 0, updated: 0, events: 0, skipped: true };
  }
  globalTracker.umairFxMonitorLock = true;
  const cycleId = `cycle-${new Date().toISOString()}`;
  try {
    const open = await listOpenSignals();
    await writeTrackerLog({
      cycleId,
      eventType: "CYCLE_START",
      message: `Checking ${open.length} open signals`,
      details: { open: open.length },
    });
    if (!open.length) {
      if (!globalTracker.umairFxPriceFeed) {
        await runScalpingScanIfDue().catch((error) => {
          console.error("Scalping scan failed", error);
        });
      }
      await runDailyBackupIfDue().catch((error) => {
        console.error("Daily backup failed", error);
      });
      return { checked: 0, updated: 0, events: 0, skipped: false };
    }

    const settings = await getAppSettings();
    const feed = await liveFeed();
    const feePct = feed.feePct ?? settings.defaultFeePct;
    const symbols = [...new Set(open.map((row) => row.symbol))];
    const quotes = await feed.getQuotes(symbols);
    const candleMap = new Map<string, Array<Pick<Candle, "time" | "high" | "low" | "close">>>();
    for (const row of open) {
      const createdSec = Math.floor(new Date(row.created_at).getTime() / 1000);
      const checkedSec = Math.floor(new Date(row.last_checked_at || row.created_at).getTime() / 1000);
      const since = settings.scalpingModeEnabled ? createdSec : checkedSec;
      const key = `${row.symbol}:${since}`;
      if (candleMap.has(key)) continue;
      candleMap.set(key, await feed.getCandles(row.symbol, Math.max(0, since - 60)));
    }

    let updated = 0;
    let events = 0;
    for (const row of open) {
      const createdSec = Math.floor(new Date(row.created_at).getTime() / 1000);
      const checkedSec = Math.floor(new Date(row.last_checked_at || row.created_at).getTime() / 1000);
      const since = settings.scalpingModeEnabled ? createdSec : checkedSec;
      await checkOne(
        row,
        quotes.get(row.symbol),
        candleMap.get(`${row.symbol}:${since}`) ?? [],
        cycleId,
        feePct,
        settings.scalpingModeEnabled,
        settings.maxHoldMinutes,
      ).then(
        (result) => {
          if (result.updated) updated += 1;
          events += result.events;
        },
      );
    }

    await writeTrackerLog({
      cycleId,
      eventType: "CYCLE_END",
      message: `Checked ${open.length} signals, updated ${updated}`,
      details: { checked: open.length, updated, events },
    });
    if (!globalTracker.umairFxPriceFeed) {
      await runScalpingScanIfDue().catch((error) => {
        console.error("Scalping scan failed", error);
      });
    }
    await runDailyBackupIfDue().catch((error) => {
      console.error("Daily backup failed", error);
    });
    return { checked: open.length, updated, events, skipped: false };
  } catch (error) {
    console.error("Monitor cycle failed", error);
    await writeTrackerLog({
      cycleId,
      eventType: "CYCLE_ERROR",
      message: error instanceof Error ? error.message : String(error),
    }).catch(() => undefined);
    throw error;
  } finally {
    globalTracker.umairFxMonitorLock = false;
  }
}

async function checkOne(
  row: SignalRow,
  quote: PriceQuote | undefined,
  candles: Array<Pick<Candle, "time" | "high" | "low" | "close">>,
  cycleId: string,
  feePct = DEFAULT_FEE_PCT,
  scalpingModeEnabled = false,
  maxHoldMinutes = 15,
) {
  const lastPrice = quote?.lastPrice ?? Number(row.current_price ?? row.last_price ?? row.entry);
  const markPrice = quote?.markPrice ?? null;
  const oldStatus = canonicalStatus(row.status);
  const result = evaluateHits({
    direction: row.direction,
    entry: Number(row.entry_price ?? row.entry),
    sl: Number(row.sl),
    tp1: Number(row.tp1),
    tp2: Number(row.tp2),
    tp3: Number(row.tp3),
    createdAt: new Date(row.created_at).toISOString(),
    timeframe: row.timeframe,
    leverage: Number(row.leverage ?? 20),
    feePct: resolveFeePct(feePct),
    lastCheckedAt: row.last_checked_at ? new Date(row.last_checked_at).toISOString() : null,
    status: row.status,
    tp1HitAt: row.tp1_hit_at ? new Date(row.tp1_hit_at).toISOString() : null,
    tp2HitAt: row.tp2_hit_at ? new Date(row.tp2_hit_at).toISOString() : null,
    tp3HitAt: row.tp3_hit_at ? new Date(row.tp3_hit_at).toISOString() : null,
    slHitAt: row.sl_hit_at ? new Date(row.sl_hit_at).toISOString() : null,
    candles,
    lastPrice,
    markPrice,
    scalpingModeEnabled,
    maxHoldMinutes,
  });

  await writeTrackerLog({
    cycleId,
    signalId: row.id,
    eventType: "CHECK",
    checkedPrice: result.currentPrice,
    oldStatus,
    newStatus: result.status,
    leveragedPnl: result.leveragedPnlPct,
    message: `${row.symbol} checked at ${result.currentPrice}`,
  });

  await updateSignalFromHit(row, {
    status: result.status,
    currentPrice: result.currentPrice,
    hitPrice: result.hitPrice,
    closePrice: result.closePrice,
    closedAt: result.closedAt,
    pnlPercent: result.pnlPercent,
    leveragedPnlPct: result.leveragedPnlPct,
    tp1HitAt: result.tp1HitAt,
    tp2HitAt: result.tp2HitAt,
    tp3HitAt: result.tp3HitAt,
    slHitAt: result.slHitAt,
    closeReason: result.closeReason,
  });

  for (const event of result.events) {
    await logEvent(row.id, event.eventType, event.status, event.hitPrice, event.pnlPercent, {
      symbol: row.symbol,
      leveragedPnlPct: event.leveragedPnlPct,
    }, event.at);
    await writeTrackerLog({
      cycleId,
      signalId: row.id,
      eventType: "STATUS_CHANGE",
      checkedPrice: event.hitPrice,
      oldStatus,
      newStatus: event.status,
      leveragedPnl: event.leveragedPnlPct,
      message: `${row.symbol} ${oldStatus} -> ${event.status}`,
    });
  }

  return {
    updated: result.status !== oldStatus || result.events.length > 0,
    events: result.events.length,
  };
}

export async function checkHits() {
  return runMonitorCycle();
}

function isBuildPhase() {
  const argv = process.argv.join(" ");
  const serving = argv.includes("start") || argv.includes("dev") || process.env.NODE_ENV === "development";
  return (
    process.env.UMAIR_FX_DISABLE_TRACKER === "1" ||
    process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.npm_lifecycle_event === "build" ||
    argv.includes("build") ||
    !serving
  );
}

export function startSignalTracker() {
  if (isBuildPhase()) return;
  if (globalTracker.umairFxTrackerStarted) return;
  globalTracker.umairFxTrackerStarted = true;
  console.log(
    JSON.stringify({
      ts: new Date().toISOString(),
      scope: "tracker",
      event: "start",
      intervalMs: MONITOR_INTERVAL_MS,
    }),
  );
  void runMonitorCycle().catch((error) => {
    console.error("Initial tracker cycle failed", error);
  });
  globalTracker.umairFxTrackerTimer = setInterval(() => {
    void runMonitorCycle().catch((error) => {
      console.error("Tracker cycle failed", error);
    });
  }, MONITOR_INTERVAL_MS);
  globalTracker.umairFxTrackerTimer.unref?.();
}

export function ensureTracker() {
  startSignalTracker();
}
