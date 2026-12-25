import { Suspense } from "react";
import { connection } from "next/server";
import Terminal from "@/components/Terminal";
import { getMarketSnapshot, scanDailySignals } from "@/lib/market";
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
  try {
    const [market, daily] = await Promise.all([getMarketSnapshot("usdt"), scanDailySignals("1h", false)]);
    return {
      overview: daily.overview ?? market.overview,
      meta: daily.meta.source === "fallback" ? market.meta : daily.meta,
      signals: daily.signals,
      error: daily.signals.length ? null : "Daily scan returned no MEXC candle signals",
    };
  } catch (error) {
    return {
      overview: null,
      meta: null,
      signals: [],
      error: error instanceof Error ? error.message : "Failed to load MEXC market data",
    };
  }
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
