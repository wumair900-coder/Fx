import { Suspense } from "react";
import { connection } from "next/server";
import Terminal from "@/components/Terminal";
import { attachChartCandles, getMarketSnapshot, scanDailySignals } from "@/lib/market";
import { enrichDailySignals } from "@/lib/store";
import type { MarketOverview, Signal, SourceMeta } from "@/lib/types";

export const maxDuration = 60;

type InitialBoard = {
  overview: MarketOverview | null;
  meta: SourceMeta | null;
  signals: Signal[];
  error: string | null;
};

async function loadInitialBoard(): Promise<InitialBoard> {
  await connection();
  const [marketResult, dailyResult] = await Promise.allSettled([
    getMarketSnapshot("usdt"),
    scanDailySignals("1h", false),
  ]);
  const market = marketResult.status === "fulfilled" ? marketResult.value : null;
  const daily = dailyResult.status === "fulfilled" ? dailyResult.value : null;
  let signals = daily?.signals ?? [];
  if (signals.length) {
    try {
      signals = await enrichDailySignals(signals);
    } catch {
      // Keep live scan results even if persistence is unavailable.
    }
    try {
      signals = await attachChartCandles(signals);
    } catch {
      // Charts can still load from /api/klines after hydration.
    }
  }
  const error =
    signals.length > 0
      ? null
      : dailyResult.status === "rejected"
        ? dailyResult.reason instanceof Error
          ? dailyResult.reason.message
          : "Failed to load MEXC market data"
        : marketResult.status === "rejected"
          ? marketResult.reason instanceof Error
            ? marketResult.reason.message
            : "Failed to load MEXC market data"
          : "Daily scan returned no MEXC candle signals";
  return {
    overview: daily?.overview ?? market?.overview ?? null,
    meta: daily?.meta ?? market?.meta ?? null,
    signals,
    error,
  };
}

async function LiveTerminal() {
  const board = await loadInitialBoard();
  return (
    <Terminal
      initialOverview={board.overview}
      initialMeta={board.meta}
      initialSignals={board.signals}
      initialError={board.error}
    />
  );
}

export default function Home() {
  return (
    <Suspense fallback={<Terminal initialPending />}>
      <LiveTerminal />
    </Suspense>
  );
}
