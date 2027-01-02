"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import CandlestickChart from "./CandlestickChart";
import ErrorBoundary from "./ErrorBoundary";
import AuthControls, { type SessionUser } from "./AuthControls";
import BacktestPanel from "./BacktestPanel";
import InstallAppButton from "./InstallAppButton";
import ShareAppButton, { OPEN_SHARE_EVENT } from "./ShareAppButton";
import SignalCard from "./SignalCard";
import OutcomeBadge from "./OutcomeBadge";
import { AnalystView, DashboardView, DerivativesView, ScannerView, WhaleView } from "./IntelligenceViews";
import MarketIntelView from "./MarketIntelView";
import AlertsView from "./AlertsView";
import PerformanceView, { TradeHistoryTable } from "./PerformanceView";
import RiskSuite from "./RiskSuite";
import AdminPanel from "./AdminPanel";
import AnnouncementBanner from "./AnnouncementBanner";
import CommunityChat from "./CommunityChat";
import MembershipPanel from "./MembershipPanel";
import StoriesPanel from "./StoriesPanel";
import HomeStories from "./stories/HomeStories";
import ResultSections, { type ResultSignal } from "./ResultSections";
import WalletPanel from "./WalletPanel";
import { useMexcSocket } from "@/hooks/useMexcSocket";
import {
  formatChangePct,
  formatCompact,
  formatDuration,
  formatFunding,
  formatPrice,
  formatTime,
  signedClass,
  tradeDurationMs,
} from "@/lib/format";
import { formatLeveragedPnl, feeDragPct } from "@/lib/leverage";
import { displaySignalStatus } from "@/lib/engine";
import {
  countOutcomes,
  isActiveOutcome,
  isLossOutcome,
  isTimeClosedOutcome,
  isWinOutcome,
  outcomeHitTime,
} from "@/lib/signalOutcome";
import { classifyFinalResult } from "@/lib/resultSections";
import { downloadText, historyToCsv } from "@/lib/vault";
import type {
  AnalystReport,
  ChartTimeframe,
  DashboardSnapshot,
  DerivativesSnapshot,
  HistorySummary,
  Listing,
  MarketOverview,
  ScannerSnapshot,
  Signal,
  SourceMeta,
  Timeframe,
  WhaleSnapshot,
} from "@/lib/types";
import { TIMEFRAMES } from "@/lib/types";

type View =
  | "dashboard"
  | "signals"
  | "scanner"
  | "charts"
  | "whales"
  | "derivatives"
  | "analyst"
  | "intel"
  | "listings"
  | "history"
  | "performance"
  | "alerts"
  | "backtest"
  | "calculator"
  | "stories"
  | "chat"
  | "membership"
  | "wallet"
  | "admin";
type HistoryFilter = "all" | "active" | "tp" | "sl" | "time" | "LONG" | "SHORT";

type HistorySignal = Signal & { status: string; createdAt: string };

const REFRESH_SECONDS = 60;

function mergeResults(previous: ResultSignal[], incoming: ResultSignal[]) {
  const byId = new Map(previous.map((item) => [item.id, item]));
  for (const item of incoming) byId.set(item.id, item);
  return [...byId.values()];
}
const AUTO_REFRESH_KEY = "umair_fx_auto_refresh_v2";
const AUTO_REFRESH_EVENT = "umair-fx-auto-refresh";

function readAutoRefresh() {
  try {
    return window.localStorage.getItem(AUTO_REFRESH_KEY) !== "0";
  } catch {
    return true;
  }
}

function subscribeAutoRefresh(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(AUTO_REFRESH_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(AUTO_REFRESH_EVENT, onStoreChange);
  };
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(res.ok ? "Unexpected server response" : `Request failed (${res.status})`);
  }
}

export default function Terminal({
  initialOverview = null,
  initialMeta = null,
  initialSignals = [],
  initialError = null,
  initialPending = false,
}: {
  initialOverview?: MarketOverview | null;
  initialMeta?: SourceMeta | null;
  initialSignals?: Signal[];
  initialError?: string | null;
  initialPending?: boolean;
}) {
  const [view, setView] = useState<View>("signals");
  const [tf, setTf] = useState<Timeframe>("1h");
  const socket = useMexcSocket();
  const [dashboard, setDashboard] = useState<DashboardSnapshot | null>(null);
  const [scannerSnap, setScannerSnap] = useState<ScannerSnapshot | null>(null);
  const [whales, setWhales] = useState<WhaleSnapshot | null>(null);
  const [derivatives, setDerivatives] = useState<DerivativesSnapshot | null>(null);
  const [analyst, setAnalyst] = useState<AnalystReport | null>(null);
  const [chartSymbol, setChartSymbol] = useState<string | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [overview, setOverview] = useState<MarketOverview | null>(initialOverview);
  const [meta, setMeta] = useState<SourceMeta | null>(initialMeta);
  const [signals, setSignals] = useState<Signal[]>(initialSignals);
  const [listings, setListings] = useState<Listing[]>([]);
  const [history, setHistory] = useState<HistorySignal[]>([]);
  const [resultSections, setResultSections] = useState<Record<"TP1" | "TP2" | "TP3" | "SL", ResultSignal[]>>({
    TP1: [],
    TP2: [],
    TP3: [],
    SL: [],
  });
  const [resultCounts, setResultCounts] = useState<Record<"TP1" | "TP2" | "TP3" | "SL", number>>({
    TP1: 0,
    TP2: 0,
    TP3: 0,
    SL: 0,
  });
  const [paywall, setPaywall] = useState(false);
  const [summary, setSummary] = useState<HistorySummary | null>(null);
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [historyQuery, setHistoryQuery] = useState("");
  const [feePct, setFeePct] = useState("0.1");
  const [checkingHits, setCheckingHits] = useState(false);
  const [selected, setSelected] = useState<Signal | null>(null);
  const [selectedListing, setSelectedListing] = useState<Listing | null>(null);
  const [chartTf, setChartTf] = useState<ChartTimeframe>("1h");
  const signalsRef = useRef<Signal[]>(initialSignals);
  const overviewRef = useRef<MarketOverview | null>(initialOverview);
  const [loading, setLoading] = useState(initialPending || (!initialSignals.length && !initialError));
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const [countdown, setCountdown] = useState(REFRESH_SECONDS);
  const autoRefresh = useSyncExternalStore(subscribeAutoRefresh, readAutoRefresh, () => true);
  const autoRefreshInFlight = useRef(false);
  const [session, setSession] = useState<SessionUser | null>(null);
  const [defaultLeverage, setDefaultLeverage] = useState("20");
  const [scanner, setScanner] = useState({
    minVolume24hUsdt: "5000000",
    maxSpreadPct: "0.25",
    minDepthUsdt: "25000",
    momentum: "18",
    trend: "18",
    volume: "14",
    volatility: "12",
    liquidity: "14",
    whaleFlow: "12",
    higherTimeframe: "12",
  });
  const [query, setQuery] = useState("");
  const [onlyNew, setOnlyNew] = useState(false);
  const [bias, setBias] = useState("");
  const [minVolume, setMinVolume] = useState("0");
  const [minChange, setMinChange] = useState("");
  const [funding, setFunding] = useState("");
  const [sort, setSort] = useState("volume");
  const [scope, setScope] = useState<"usdt" | "all">("usdt");

  const loadMarket = useCallback(async () => {
    const res = await fetch(`/api/market?scope=${scope}`, { cache: "no-store" });
    const json = await readJson<{ error?: string; overview?: MarketOverview; meta?: SourceMeta }>(res);
    if (!res.ok) throw new Error(json.error || "Market data unavailable");
    if (json.overview) {
      overviewRef.current = json.overview;
      setOverview(json.overview);
    }
    if (json.meta) setMeta(json.meta);
  }, [scope]);

  const loadSignals = useCallback(
    async (refresh = false, silent = false) => {
      if (!silent) setScanning(true);
      try {
        const res = await fetch(`/api/signals/daily?tf=${tf}${refresh ? "&refresh=1" : ""}`, { cache: "no-store" });
        const json = await readJson<{
          error?: string;
          signals?: Signal[];
          overview?: MarketOverview;
          meta?: SourceMeta;
        }>(res);
        const nextSignals = json.signals || [];
        if (res.status === 402) {
          setPaywall(true);
          signalsRef.current = [];
          setSignals([]);
          if (!silent) setError(null);
          return;
        }
        setPaywall(false);
        if (!res.ok) {
          if (signalsRef.current.length) {
            if (!silent) setError(json.error || "Live refresh failed; showing the last available signals");
            return;
          }
          throw new Error(json.error || "Signal scan failed");
        }
        if (!nextSignals.length) {
          const held = signalsRef.current.filter((signal) =>
            ["ACTIVE", "OPEN", "TP1_HIT", "TP2_HIT", undefined].includes(signal.status as "ACTIVE" | "OPEN" | "TP1_HIT" | "TP2_HIT" | undefined),
          );
          if (held.length) {
            signalsRef.current = held;
            setSignals(held);
            if (!silent) setError(json.error || null);
            return;
          }
          signalsRef.current = [];
          setSignals([]);
          if (!silent) setError(null);
          return;
        }
        const mergedSignals = nextSignals.map((signal) => {
          const previous = signalsRef.current.find((item) => item.id === signal.id);
          const withCandles = previous?.candles?.length && !signal.candles?.length ? { ...signal, candles: previous.candles } : signal;
          if (!previous) return withCandles;
          return {
            ...withCandles,
            entry: previous.createdAt ? previous.entry : withCandles.entry,
            entryLow: previous.createdAt ? previous.entryLow : withCandles.entryLow,
            entryHigh: previous.createdAt ? previous.entryHigh : withCandles.entryHigh,
            tp1: previous.createdAt ? previous.tp1 : withCandles.tp1,
            tp2: previous.createdAt ? previous.tp2 : withCandles.tp2,
            tp3: previous.createdAt ? previous.tp3 : withCandles.tp3,
            sl: previous.createdAt ? previous.sl : withCandles.sl,
            leverage: withCandles.leverage ?? previous.leverage,
            liquidationPrice: withCandles.liquidationPrice ?? previous.liquidationPrice,
            slBeyondLiquidation: withCandles.slBeyondLiquidation ?? previous.slBeyondLiquidation,
            status: withCandles.status ?? previous.status,
            createdAt: withCandles.createdAt ?? previous.createdAt,
            closedAt: withCandles.closedAt ?? previous.closedAt,
            closePrice: withCandles.closePrice ?? previous.closePrice,
            leveragedPnlPct: withCandles.leveragedPnlPct ?? previous.leveragedPnlPct,
          };
        });
        signalsRef.current = mergedSignals;
        setSignals(mergedSignals);
        if (json.overview) {
          const current = overviewRef.current;
          const nextOverview =
            current && current.lastUpdated > json.overview.lastUpdated
              ? { ...json.overview, lastUpdated: current.lastUpdated }
              : json.overview;
          overviewRef.current = nextOverview;
          setOverview(nextOverview);
        }
        if (json.meta) setMeta(json.meta);
        if (!silent) setError(null);
      } finally {
        if (!silent) setScanning(false);
      }
    },
    [tf],
  );

  const listingsAbort = useRef<AbortController | null>(null);
  const listingsSeq = useRef(0);

  const loadListings = useCallback(async () => {
    const params = new URLSearchParams({
      q: query,
      scope,
      sort,
      tf,
      minVolume,
    });
    if (onlyNew) params.set("new", "1");
    if (bias) params.set("bias", bias);
    if (minChange) params.set("minChange", minChange);
    if (funding) params.set("funding", funding);
    if (bias) params.set("biasScan", "1");
    listingsAbort.current?.abort();
    const controller = new AbortController();
    listingsAbort.current = controller;
    const seq = ++listingsSeq.current;
    const res = await fetch(`/api/listings?${params.toString()}`, { cache: "no-store", signal: controller.signal });
    const json = await readJson<{
      error?: string;
      listings?: Listing[];
      overview?: MarketOverview;
      meta?: SourceMeta;
    }>(res);
    if (seq !== listingsSeq.current) return;
    if (!res.ok) throw new Error(json.error || "Listings unavailable");
    setListings(json.listings || []);
    if (json.overview) {
      overviewRef.current = json.overview;
      setOverview(json.overview);
    }
    if (json.meta) setMeta(json.meta);
  }, [query, scope, sort, tf, minVolume, onlyNew, bias, minChange, funding]);

  const loadHistory = useCallback(async (full = false) => {
    const res = await fetch(`/api/signals/history?fee=${encodeURIComponent(feePct)}&limit=50&offset=0`, { cache: "no-store" });
    const json = await readJson<{
      error?: string;
      signals?: HistorySignal[];
      summary?: HistorySummary;
      total?: number;
    }>(res);
    if (res.status === 402) {
      setPaywall(true);
      setHistory([]);
      setSummary(null);
      setResultSections({ TP1: [], TP2: [], TP3: [], SL: [] });
      return;
    }
    if (!json.signals || !json.summary) throw new Error(json.error || "History unavailable");
    setHistory((prev) => {
      const byId = new Map(prev.map((item) => [item.id, item]));
      for (const item of json.signals as HistorySignal[]) byId.set(item.id, item);
      return [...byId.values()].sort((a, b) => Date.parse(b.createdAt || b.timestamp) - Date.parse(a.createdAt || a.timestamp));
    });
    setSummary(json.summary);
    const resultsRes = await fetch(`/api/signals/results?fee=${encodeURIComponent(feePct)}&limit=40&offset=0`, { cache: "no-store" });
    const resultsJson = await readJson<{
      sections?: Record<"TP1" | "TP2" | "TP3" | "SL", ResultSignal[]>;
      counts?: Record<"TP1" | "TP2" | "TP3" | "SL", number>;
    }>(resultsRes);
    if (resultsJson.sections) {
      setResultSections((prev) => ({
        TP1: mergeResults(prev.TP1, resultsJson.sections?.TP1 || []),
        TP2: mergeResults(prev.TP2, resultsJson.sections?.TP2 || []),
        TP3: mergeResults(prev.TP3, resultsJson.sections?.TP3 || []),
        SL: mergeResults(prev.SL, resultsJson.sections?.SL || []),
      }));
    }
    if (resultsJson.counts) setResultCounts(resultsJson.counts);
    if (full && (json.total ?? 0) > (json.signals?.length ?? 0)) {
      let offset = json.signals?.length ?? 0;
      while (offset < (json.total ?? 0)) {
        const nextRes = await fetch(`/api/signals/history?fee=${encodeURIComponent(feePct)}&limit=50&offset=${offset}`, { cache: "no-store" });
        const nextJson = await readJson<{ signals?: HistorySignal[] }>(nextRes);
        const batch = nextJson.signals || [];
        if (!batch.length) break;
        setHistory((prev) => {
          const byId = new Map(prev.map((item) => [item.id, item]));
          for (const item of batch) byId.set(item.id, item);
          return [...byId.values()].sort((a, b) => Date.parse(b.createdAt || b.timestamp) - Date.parse(a.createdAt || a.timestamp));
        });
        offset += batch.length;
      }
      let resultOffset = 40;
      for (let page = 0; page < 20; page++) {
        const nextResults = await fetch(`/api/signals/results?fee=${encodeURIComponent(feePct)}&limit=40&offset=${resultOffset}`, { cache: "no-store" });
        const nextJson = await readJson<{ sections?: Record<"TP1" | "TP2" | "TP3" | "SL", ResultSignal[]>; counts?: Record<"TP1" | "TP2" | "TP3" | "SL", number> }>(nextResults);
        if (!nextJson.sections) break;
        setResultSections((prev) => ({
          TP1: mergeResults(prev.TP1, nextJson.sections?.TP1 || []),
          TP2: mergeResults(prev.TP2, nextJson.sections?.TP2 || []),
          TP3: mergeResults(prev.TP3, nextJson.sections?.TP3 || []),
          SL: mergeResults(prev.SL, nextJson.sections?.SL || []),
        }));
        const loaded = Math.max(
          nextJson.sections.TP1.length,
          nextJson.sections.TP2.length,
          nextJson.sections.TP3.length,
          nextJson.sections.SL.length,
        );
        if (loaded < 40) break;
        resultOffset += 40;
      }
    }
    if (json.error) setError(json.error);
  }, [feePct]);

  const loadResultSections = useCallback(async () => {
    const resultsRes = await fetch(`/api/signals/results?fee=${encodeURIComponent(feePct)}&limit=40&offset=0`, { cache: "no-store" });
    if (resultsRes.status === 402) {
      setPaywall(true);
      setResultSections({ TP1: [], TP2: [], TP3: [], SL: [] });
      setResultCounts({ TP1: 0, TP2: 0, TP3: 0, SL: 0 });
      return;
    }
    const resultsJson = await readJson<{
      sections?: Record<"TP1" | "TP2" | "TP3" | "SL", ResultSignal[]>;
      counts?: Record<"TP1" | "TP2" | "TP3" | "SL", number>;
    }>(resultsRes);
    if (resultsJson.sections) setResultSections(resultsJson.sections);
    if (resultsJson.counts) setResultCounts(resultsJson.counts);
  }, [feePct]);

  const checkLiveHits = useCallback(async (silent = false) => {
    if (!silent) setCheckingHits(true);
    try {
      const res = await fetch(`/api/signals/check-hits?fee=${encodeURIComponent(feePct)}`, { cache: "no-store" });
      const json = await readJson<{ error?: string; signals?: HistorySignal[]; summary?: HistorySummary }>(res);
      if (res.status === 402) {
        setPaywall(true);
        setHistory([]);
        setSummary(null);
        return;
      }
      if (!res.ok) throw new Error(json.error || "Hit check failed");
      setHistory((prev) => {
        const incoming = (json.signals || []) as HistorySignal[];
        if (!(json as { partial?: boolean }).partial) return incoming;
        const byId = new Map(prev.map((item) => [item.id, item]));
        for (const item of incoming) byId.set(item.id, { ...byId.get(item.id), ...item });
        return [...byId.values()];
      });
      if (!json.summary) throw new Error("Hit check response did not include database counters");
      setSummary(json.summary);
      await loadResultSections();
      setSignals((prev) =>
        prev.map((signal) => {
          const saved = (json.signals || []).find((item) => item.id === signal.id);
          return saved
            ? {
                ...signal,
                entry: saved.entry,
                entryLow: saved.entryLow,
                entryHigh: saved.entryHigh,
                tp1: saved.tp1,
                tp2: saved.tp2,
                tp3: saved.tp3,
                sl: saved.sl,
                leverage: saved.leverage,
                liquidationPrice: saved.liquidationPrice,
                slBeyondLiquidation: saved.slBeyondLiquidation,
                status: saved.status,
                displayStatus: saved.displayStatus ?? displaySignalStatus(saved.status),
                result: saved.result ?? signal.result,
                currentPrice: saved.currentPrice,
                lastPrice: saved.currentPrice ?? saved.lastPrice,
                hitPrice: saved.hitPrice,
                closePrice: saved.closePrice,
                closedAt: saved.closedAt,
                createdAt: saved.createdAt,
                timestamp: saved.createdAt || saved.timestamp,
                pnlPercent: saved.pnlPercent,
                leveragedPnlPct: saved.leveragedPnlPct,
                tp1HitAt: saved.tp1HitAt,
                tp2HitAt: saved.tp2HitAt,
                tp3HitAt: saved.tp3HitAt,
                slHitAt: saved.slHitAt,
              }
            : signal;
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Hit check failed");
      throw err;
    } finally {
      if (!silent) setCheckingHits(false);
    }
  }, [feePct, loadResultSections]);

  const loadIntel = useCallback(async () => {
    const [dash, scan, whale, deriv, report] = await Promise.all([
      fetch("/api/dashboard", { cache: "no-store" }).then((res) => readJson<{ dashboard?: DashboardSnapshot }>(res)),
      fetch("/api/scanner", { cache: "no-store" }).then((res) => readJson<{ scanner?: ScannerSnapshot }>(res)),
      fetch("/api/whales", { cache: "no-store" }).then((res) => readJson<{ whales?: WhaleSnapshot }>(res)),
      fetch("/api/derivatives", { cache: "no-store" }).then((res) => readJson<{ derivatives?: DerivativesSnapshot }>(res)),
      fetch("/api/analyst", { cache: "no-store" }).then((res) => readJson<{ analyst?: AnalystReport }>(res)),
    ]);
    if (dash.dashboard) setDashboard(dash.dashboard);
    if (scan.scanner) setScannerSnap(scan.scanner);
    if (whale.whales) setWhales(whale.whales);
    if (deriv.derivatives) setDerivatives(deriv.derivatives);
    if (report.analyst) setAnalyst(report.analyst);
  }, []);

  const openCoinChart = useCallback((symbol: string) => {
    setChartSymbol(symbol);
    setSelected(null);
    setSelectedListing(null);
    setChartTf("15m");
    setView("charts");
  }, []);

  const selectChartSignal = useCallback((signal: Signal) => {
    setChartSymbol(null);
    setSelected(signal);
    setSelectedListing(null);
    setChartTf(signal.timeframe);
  }, []);

  const analyzePair = useCallback(
    async (symbol: string, timeframe: Timeframe) => {
      setScanning(true);
      try {
        const res = await fetch(`/api/signals/analyze?symbol=${encodeURIComponent(symbol)}&tf=${timeframe}`, {
          cache: "no-store",
        });
        const json = await readJson<{
          error?: string;
          signal?: Signal | null;
          listing?: Listing | null;
          meta?: SourceMeta;
        }>(res);
        if (!res.ok || !json.signal) throw new Error(json.error || "Analysis failed");
        setSelected(json.signal);
        setSelectedListing(json.listing ?? null);
        setChartTf(timeframe);
        if (json.meta) setMeta(json.meta);
        setError(null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Analysis failed");
      } finally {
        setScanning(false);
      }
    },
    [],
  );

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => readJson<{ user?: SessionUser | null; error?: string }>(r))
      .then((json) => setSession(json.user ?? null))
      .catch(() => setSession(null));
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => readJson<{ settings?: {
        defaultLeverage: number;
        defaultFeePct: number;
        minVolume24hUsdt: number;
        maxSpreadPct: number;
        minDepthUsdt: number;
        confluenceWeights: Record<string, number>;
      }; error?: string }>(r))
      .then((json) => {
        if (!json.settings) return;
        setDefaultLeverage(String(json.settings.defaultLeverage));
        setFeePct(String(json.settings.defaultFeePct));
        setScanner({
          minVolume24hUsdt: String(json.settings.minVolume24hUsdt),
          maxSpreadPct: String(json.settings.maxSpreadPct),
          minDepthUsdt: String(json.settings.minDepthUsdt),
          momentum: String(json.settings.confluenceWeights.momentum),
          trend: String(json.settings.confluenceWeights.trend),
          volume: String(json.settings.confluenceWeights.volume),
          volatility: String(json.settings.confluenceWeights.volatility),
          liquidity: String(json.settings.confluenceWeights.liquidity),
          whaleFlow: String(json.settings.confluenceWeights.whaleFlow),
          higherTimeframe: String(json.settings.confluenceWeights.higherTimeframe),
        });
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!signalsRef.current.length) setLoading(true);
      try {
        try {
          await loadMarket();
        } catch (err) {
          if (!overviewRef.current) throw err;
        }
        if (view === "signals" || view === "dashboard" || view === "analyst") await loadSignals(false);
        if (view === "signals") {
          await loadResultSections();
          await loadHistory(false);
        }
        if (view === "history" || view === "performance") await loadHistory(true);
        if (["dashboard", "scanner", "whales", "derivatives", "analyst"].includes(view)) {
          await loadIntel().catch(() => undefined);
        }
        await checkLiveHits();
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view, session?.id, loadMarket, loadSignals, loadHistory, loadResultSections, checkLiveHits, loadIntel]);

  useEffect(() => {
    if (view !== "listings") return;
    const handle = window.setTimeout(() => {
      loadListings().catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Listings unavailable");
      });
    }, 220);
    return () => window.clearTimeout(handle);
  }, [view, loadListings]);

  useEffect(() => {
    if (!autoRefresh) return;
    const tick = setInterval(() => {
      if (document.hidden) return;
      setCountdown((value) => {
        if (value <= 1) {
          if (!autoRefreshInFlight.current) {
            autoRefreshInFlight.current = true;
            const jobs: Promise<unknown>[] = [loadMarket().catch(() => undefined), checkLiveHits(true).catch(() => undefined)];
            if (view === "signals" || view === "charts" || view === "dashboard") jobs.push(loadSignals(false, true).catch(() => undefined));
            if (view === "listings") jobs.push(loadListings().catch(() => undefined));
            if (view === "history" || view === "performance") jobs.push(loadHistory().catch(() => undefined));
            if (["dashboard", "scanner", "whales", "derivatives", "analyst"].includes(view)) {
              jobs.push(loadIntel().catch(() => undefined));
            }
            void Promise.allSettled(jobs).finally(() => {
              autoRefreshInFlight.current = false;
            });
          }
          return REFRESH_SECONDS;
        }
        return value - 1;
      });
    }, 1000);
    return () => clearInterval(tick);
  }, [autoRefresh, view, loadMarket, loadSignals, loadListings, loadHistory, checkLiveHits, loadIntel]);

  function toggleAutoRefresh() {
    const next = !autoRefresh;
    try {
      window.localStorage.setItem(AUTO_REFRESH_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage failures; the default remains on for this visit.
    }
    window.dispatchEvent(new Event(AUTO_REFRESH_EVENT));
    if (next) setCountdown(REFRESH_SECONDS);
  }

  const historyCounts = useMemo(() => countOutcomes(history), [history]);

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toUpperCase();
    const rows = history.filter((item) => {
      if (q && !item.symbol.includes(q)) return false;
      if (historyFilter === "active") return isActiveOutcome(item);
      if (historyFilter === "tp") return isWinOutcome(item);
      if (historyFilter === "sl") return isLossOutcome(item);
      if (historyFilter === "time") return isTimeClosedOutcome(item);
      if (historyFilter === "LONG" || historyFilter === "SHORT") return item.direction === historyFilter;
      return true;
    });
    if (historyFilter === "tp" || historyFilter === "sl" || historyFilter === "time") {
      return [...rows].sort((a, b) => outcomeHitTime(b) - outcomeHitTime(a));
    }
    return [...rows].sort((a, b) => outcomeHitTime(b) - outcomeHitTime(a));
  }, [history, historyFilter, historyQuery]);

  const activeSignals = useMemo(
    () => signals.filter((signal) => classifyFinalResult(signal) === "OPEN"),
    [signals],
  );

  const signalResultSections = useMemo(() => {
    const mergeLive = (section: "TP1" | "TP2" | "TP3" | "SL") => {
      const live = signals
        .filter((signal) => classifyFinalResult(signal) === section)
        .map((signal) => ({
          id: signal.id,
          symbol: signal.symbol,
          direction: signal.direction,
          entry: signal.entry,
          tp1: signal.tp1,
          tp2: signal.tp2,
          tp3: signal.tp3,
          sl: signal.sl,
          createdAt: signal.createdAt || signal.timestamp,
          finalResult: section,
          status: signal.status,
        }));
      return mergeResults(resultSections[section], live);
    };
    return {
      TP1: mergeLive("TP1"),
      TP2: mergeLive("TP2"),
      TP3: mergeLive("TP3"),
      SL: mergeLive("SL"),
    };
  }, [resultSections, signals]);

  const recentResults = useMemo(() => {
    return history
      .filter((item) => isWinOutcome(item) || isLossOutcome(item))
      .sort((a, b) => outcomeHitTime(b) - outcomeHitTime(a))
      .slice(0, 8);
  }, [history]);

  const activeChartSignal = chartSymbol && !selected ? null : (selected ?? signals[0] ?? null);
  const activeChartSymbol = chartSymbol ?? activeChartSignal?.symbol ?? null;

  const sourceClass = !meta ? "cached" : meta.source === "live" ? "live" : meta.source === "cached" ? "cached" : "fallback";
  const sourceLabel = !meta
    ? "Loading market"
    : meta.source === "live"
      ? "Live from MEXC"
      : meta.source === "cached"
        ? "Cached MEXC"
        : "Fallback cache";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img className="brand-logo" src="/logo.png" alt="UMAIR_FX logo, the owner holding a phone" width={48} height={48} />
          <div>
            <h1>UMAIR_FX</h1>
            <p className="paper-notice">No Financial Advice</p>
          </div>
        </div>
        <div className="top-meta">
          <span className={`pill ${sourceClass}`}>
            <i className="dot" />
            {sourceLabel}
          </span>
          <span className={`pill ${socket.status === "live" ? "live" : socket.status === "fallback" ? "fallback" : "cached"}`}>
            <i className="dot" />
            WS {socket.status === "live" ? "Live" : socket.status === "fallback" ? "REST fallback" : socket.status}
            {socket.lastUpdate ? ` · ${formatTime(socket.lastUpdate)}` : ""}
          </span>
          <button
            className={`pill auto-refresh ${autoRefresh ? "live" : ""}`}
            type="button"
            onClick={toggleAutoRefresh}
            aria-pressed={autoRefresh}
            title={autoRefresh ? "Auto 60s Refresh is on" : "Auto 60s Refresh is off"}
          >
            <i className="dot" />
            {autoRefresh ? `Auto 60s Refresh ON · ${countdown}s` : "Auto 60s Refresh OFF"}
          </button>
          <AuthControls user={session} onUser={setSession} />
          <ShareAppButton />
          <InstallAppButton />
        </div>
      </header>

      <section className="mobile-summary-bar" aria-label="Market and signal summary">
        <span>Pairs <strong className="num">{overview?.pairsDetected ?? "—"}</strong></span>
        <span>Active <strong className="num">{summary?.active ?? 0}</strong></span>
        <span className="up">WIN <strong className="num">{summary?.tpHits ?? 0}</strong></span>
        <span className="down">LOSS <strong className="num">{summary?.slHits ?? 0}</strong></span>
        <span>WR <strong className="num">{summary ? `${(summary.winRate * 100).toFixed(0)}%` : "—"}</strong></span>
        <span>KSA (UTC+3)</span>
      </section>

      <section className="overview desktop-stats">
        <div className="stat">
          <span>Pairs detected</span>
          <strong className="num">{overview?.pairsDetected ?? "—"}</strong>
        </div>
        <div className="stat">
          <span>Bullish / Bearish</span>
          <strong className="num">
            <span className="up">{overview?.bullish ?? "—"}</span>
            {" / "}
            <span className="down">{overview?.bearish ?? "—"}</span>
          </strong>
        </div>
        <div className="stat">
          <span>Bullish ratio</span>
          <strong className="num">{overview ? `${(overview.bullishRatio * 100).toFixed(1)}%` : "—"}</strong>
        </div>
        <div className="stat">
          <span>Top gainer</span>
          <strong className="num up">
            {overview?.topGainer ? `${overview.topGainer.symbol} ${formatChangePct(overview.topGainer.change24h)}` : "—"}
          </strong>
        </div>
        <div className="stat">
          <span>Top loser</span>
          <strong className="num down">
            {overview?.topLoser ? `${overview.topLoser.symbol} ${formatChangePct(overview.topLoser.change24h)}` : "—"}
          </strong>
        </div>
        <div className="stat">
          <span>Last updated · KSA</span>
          <strong className="num" style={{ fontSize: 12 }}>
            {overview ? formatTime(overview.lastUpdated) : "—"}
          </strong>
        </div>
      </section>

      <section className="analytics-bar desktop-stats">
        <div className="stat">
          <span>Total Signals</span>
          <strong className="num">{summary?.total ?? 0}</strong>
        </div>
        <div className="stat">
          <span>Active</span>
          <strong className="num">{summary?.active ?? 0}</strong>
        </div>
        <div className="stat">
          <span>TP Hits</span>
          <strong className="num up">
            {summary?.tpHits ?? 0}
            <small>
              {" "}
              TP1 {summary?.tp1Hits ?? 0} · TP2 {summary?.tp2Hits ?? 0} · TP3 {summary?.tp3Hits ?? 0}
            </small>
          </strong>
        </div>
        <div className="stat">
          <span>SL Hits (Losses)</span>
          <strong className="num down">{summary?.slHits ?? 0}</strong>
        </div>
        <div className="stat">
          <span>Win Rate</span>
          <strong className="num">{summary ? `${(summary.winRate * 100).toFixed(1)}%` : "—"}</strong>
        </div>
        <div className="stat">
          <span>Total Leveraged PnL</span>
          <strong className={`num ${(summary?.cumulativeLeveragedPnl ?? 0) >= 0 ? "up" : "down"}`}>
            {summary ? formatLeveragedPnl(summary.cumulativeLeveragedPnl ?? 0) : "—"}
          </strong>
        </div>
      </section>
      <details className="settings-fold">
        <summary>Scanner, fee, and leverage settings</summary>
      <div className="fee-bar">
        <label>
          Fee %
          <input
            className="num"
            value={feePct}
            onChange={(event) => setFeePct(event.target.value)}
            inputMode="decimal"
          />
        </label>
        <span>Net leveraged PnL subtracts round-trip fee × leverage. Default 0.1%.</span>
        {session?.role === "owner" ? (
          <>
            <label>
              Default leverage
              <input className="num" value={defaultLeverage} onChange={(event) => setDefaultLeverage(event.target.value)} inputMode="decimal" />
            </label>
            <button
              className="btn"
              type="button"
              onClick={() => {
                fetch("/api/settings", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ defaultLeverage: Number(defaultLeverage), defaultFeePct: Number(feePct) }),
                })
                  .then(async (res) => {
                    const json = await readJson<{ error?: string; settings?: { defaultLeverage: number; defaultFeePct: number } }>(res);
                    if (!res.ok || !json.settings) throw new Error(json.error || "Could not save settings");
                    setDefaultLeverage(String(json.settings.defaultLeverage));
                    setFeePct(String(json.settings.defaultFeePct));
                    setError(null);
                  })
                  .catch((err) => setError(err instanceof Error ? err.message : "Could not save settings"));
              }}
            >
              Save owner settings
            </button>
          </>
        ) : null}
      </div>
      <section className="scanner-settings">
        {(
          [
            ["minVolume24hUsdt", "Min 24h volume"],
            ["maxSpreadPct", "Max spread %"],
            ["minDepthUsdt", "Min depth USDT"],
            ["momentum", "Weight momentum"],
            ["trend", "Weight trend"],
            ["volume", "Weight volume"],
            ["volatility", "Weight volatility"],
            ["liquidity", "Weight liquidity"],
            ["whaleFlow", "Weight whale flow"],
            ["higherTimeframe", "Weight 4h trend"],
          ] as const
        ).map(([key, label]) => (
          <label key={key}>
            {label}
            <input
              className="num"
              value={scanner[key]}
              readOnly={session?.role !== "owner"}
              onChange={(event) => setScanner((prev) => ({ ...prev, [key]: event.target.value }))}
            />
          </label>
        ))}
        {session?.role === "owner" ? (
          <button
            className="btn"
            type="button"
            onClick={() => {
              fetch("/api/settings", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  defaultLeverage: Number(defaultLeverage),
                  defaultFeePct: Number(feePct),
                  minVolume24hUsdt: Number(scanner.minVolume24hUsdt),
                  maxSpreadPct: Number(scanner.maxSpreadPct),
                  minDepthUsdt: Number(scanner.minDepthUsdt),
                  confluenceWeights: {
                    momentum: Number(scanner.momentum),
                    trend: Number(scanner.trend),
                    volume: Number(scanner.volume),
                    volatility: Number(scanner.volatility),
                    liquidity: Number(scanner.liquidity),
                    whaleFlow: Number(scanner.whaleFlow),
                    higherTimeframe: Number(scanner.higherTimeframe),
                  },
                }),
              })
                .then(async (res) => {
                  const json = await readJson<{ error?: string }>(res);
                  if (!res.ok) throw new Error(json.error || "Could not save scanner settings");
                  setError(null);
                })
                .catch((err) => setError(err instanceof Error ? err.message : "Could not save scanner settings"));
            }}
          >
            Save scanner settings
          </button>
        ) : (
          <p className="backtest-note">Scanner settings are read-only unless the owner is signed in.</p>
        )}
      </section>
      </details>

      <div className="workspace">
        <nav className="sidenav">
          {(
            [
              ["dashboard", "Dashboard"],
              ["signals", "Daily Signals"],
              ["scanner", "Market Scanner"],
              ["charts", "Charts"],
              ["whales", "Whale Tracker"],
              ["derivatives", "OI & Funding"],
              ["analyst", "Market Analyst"],
              ["intel", "Market Intel"],
              ["listings", "Listings Explorer"],
              ["history", "Trade History"],
              ["wallet", "Wallet"],
              ["performance", "Performance"],
              ["calculator", "Risk Suite"],
              ["alerts", "Alerts"],
              ["backtest", "Backtest (90d)"],
              ["stories", "Stories"],
              ["chat", "Community Chat"],
              ["membership", "Membership"],
              ["admin", "Admin Panel"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} className={`nav-btn ${view === id ? "active" : ""}`} onClick={() => setView(id)} type="button">
              {label}
            </button>
          ))}
        </nav>

        <main className="main">
          <ErrorBoundary label="terminal">
          {error && !paywall ? <div className="error-banner">{error}. Prices are never invented; retry when MEXC responds.</div> : null}
          <AnnouncementBanner />
          {view === "stories" && <StoriesPanel session={session} signals={signals} />}
          {view === "chat" && <CommunityChat session={session} />}
          {view === "membership" && <MembershipPanel session={session} />}
          {view === "wallet" && <WalletPanel session={session} />}
          {view === "admin" && <AdminPanel session={session} />}

          {view === "dashboard" && <DashboardView dashboard={dashboard} onOpen={openCoinChart} />}
          {view === "scanner" && <ScannerView scanner={scannerSnap} onOpen={openCoinChart} />}
          {view === "whales" && <WhaleView whales={whales} />}
          {view === "derivatives" && <DerivativesView derivatives={derivatives} />}
          {view === "analyst" && (
            <AnalystView
              analyst={analyst}
              signalNotes={signals.map((signal) => ({
                symbol: signal.symbol,
                analysis: signal.analysis,
                reasons: signal.reasons,
              }))}
            />
          )}
          {view === "intel" && <MarketIntelView listings={listings} preferredSymbol={chartSymbol} />}

          {view === "signals" && paywall ? (
            <section className="phase3-panel">
              <h2>Subscription required</h2>
              <p>Sign in and keep an active paid subscription to receive new signals. When a subscription expires, signal delivery stops until you renew.</p>
              <button className="btn primary" type="button" onClick={() => setView("membership")}>
                Open membership
              </button>
            </section>
          ) : null}
          {view === "signals" && !paywall && (
            <>
              <HomeStories session={session} signals={signals} />
              <div className="toolbar">
                <div>
                  <h2>Daily Signals</h2>
                  <p>Each coin gets at most one signal per 24 hours. The app issues 20 to 25 of the strongest signals per rolling day. Only pairs at or above the minimum confluence score are shown.</p>
                </div>
                <div className="controls">
                  <div className="tf">
                    {TIMEFRAMES.map((item) => (
                      <button key={item} className={tf === item ? "active" : ""} onClick={() => setTf(item)} type="button">
                        {item}
                      </button>
                    ))}
                  </div>
                  <button className="btn primary" type="button" disabled={scanning} onClick={() => loadSignals(true)}>
                    {scanning ? "Scanning…" : "Rescan"}
                  </button>
                </div>
              </div>
              <ResultSections sections={signalResultSections} counts={resultCounts} collapsible />
              <div className="signal-board">
                <details className="result-section signal-board-section" open>
                  <summary>
                    <h3>Open / Active signals</h3>
                    <span className="num">{activeSignals.length}</span>
                  </summary>
                  {loading && !signals.length ? <div className="loading">Scanning liquid MEXC USDT-M perpetuals…</div> : null}
                  {!loading && !activeSignals.length ? (
                    <div className="empty">No open signals on this scan. The bar is not lowered and no signal is invented.</div>
                  ) : (
                    <div className="grid-signals">
                      {activeSignals.map((signal, index) => (
                        <SignalCard
                          key={signal.id}
                          signal={signal}
                          defaultOpen={index === 0}
                          onFullChart={() => {
                            selectChartSignal(signal);
                            setView("charts");
                          }}
                        />
                      ))}
                    </div>
                  )}
                </details>
              </div>
              {recentResults.length ? (
                <div className="recent-results" aria-label="Recent results">
                  <span className="recent-results-label">Recent Results</span>
                  {recentResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={`recent-chip ${isWinOutcome(item) ? "win" : "loss"}`}
                      onClick={() => {
                        selectChartSignal(item);
                        setView("charts");
                      }}
                    >
                      <OutcomeBadge signal={item} />
                      <span>{item.symbol.replace("_", "")}</span>
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          )}

          {view === "charts" && (
            <>
              <div className="toolbar">
                <div>
                  <h2>Signal Charts</h2>
                  <p>Live candlesticks with entry, take-profit, and stop levels for the selected setup.</p>
                </div>
              </div>
              <div className="chart-picker">
                <label className="chart-select-label">
                  Coin / signal
                  <select
                    value={selected?.id ?? (chartSymbol ? "" : signals[0]?.id ?? "")}
                    onChange={(event) => {
                      const next = signals.find((signal) => signal.id === event.target.value);
                      if (next) selectChartSignal(next);
                    }}
                  >
                    {chartSymbol && !selected ? <option value="">{chartSymbol.replace("_", "")} live</option> : null}
                    {selected && !signals.some((signal) => signal.id === selected.id) ? (
                      <option value={selected.id}>
                        {selected.symbol.replace("_", "")} {selected.direction} {selected.timeframe}
                      </option>
                    ) : null}
                    {signals.map((signal) => (
                      <option key={signal.id} value={signal.id}>
                        {signal.symbol.replace("_", "")} {signal.direction} {signal.timeframe}
                      </option>
                    ))}
                  </select>
                </label>
                <div className="chart-pills">
                  {signals.map((signal) => (
                    <button
                      key={signal.id}
                      className={`pill ${!chartSymbol && (selected?.id === signal.id || (!selected && signals[0]?.id === signal.id)) ? "cached" : ""}`}
                      type="button"
                      onClick={() => selectChartSignal(signal)}
                    >
                      {signal.symbol.replace("_", "")} {signal.direction}
                    </button>
                  ))}
                </div>
              </div>
              {activeChartSymbol ? (
                <div className="card" style={{ padding: 12 }}>
                  <ErrorBoundary label="full chart">
                    <CandlestickChart
                      key={`${activeChartSymbol}-${chartTf}`}
                      symbol={activeChartSymbol}
                      timeframe={chartTf}
                      onTimeframe={setChartTf}
                      signal={activeChartSignal}
                      initialCandles={
                        !chartSymbol && chartTf === activeChartSignal?.timeframe
                          ? activeChartSignal?.candles
                          : undefined
                      }
                      height={320}
                      interactive
                    />
                  </ErrorBoundary>
                </div>
              ) : (
                <div className="empty">Open a coin from the scanner or wait for daily signals to load a chart.</div>
              )}
            </>
          )}

          {view === "listings" && (
            <>
              <div className="toolbar">
                <div>
                  <h2>MEXC Futures Listings</h2>
                  <p>Search any active contract, filter the tape, and open a live signal breakdown.</p>
                </div>
              </div>
              <div className="filters">
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search BTC, ETH, SOL…" />
                <select value={scope} onChange={(e) => setScope(e.target.value as "usdt" | "all")}>
                  <option value="usdt">USDT-M perpetuals</option>
                  <option value="all">All active futures</option>
                </select>
                <select value={bias} onChange={(e) => setBias(e.target.value)}>
                  <option value="">Long / Short bias</option>
                  <option value="LONG">Long bias</option>
                  <option value="SHORT">Short bias</option>
                </select>
                <select value={minVolume} onChange={(e) => setMinVolume(e.target.value)}>
                  <option value="0">Any 24h volume</option>
                  <option value="1000000">≥ 1M USDT</option>
                  <option value="10000000">≥ 10M USDT</option>
                  <option value="50000000">≥ 50M USDT</option>
                </select>
                <select value={minChange} onChange={(e) => setMinChange(e.target.value)}>
                  <option value="">Any 24h change</option>
                  <option value="3">Gainers ≥ +3%</option>
                  <option value="0">Up on day</option>
                  <option value="-3">Down at least 3% uses loser sort</option>
                </select>
                <select value={funding} onChange={(e) => setFunding(e.target.value)}>
                  <option value="">Any funding</option>
                  <option value="positive">Positive funding</option>
                  <option value="negative">Negative funding</option>
                </select>
                <select value={sort} onChange={(e) => setSort(e.target.value)}>
                  <option value="volume">Sort: volume</option>
                  <option value="change">Sort: gainers</option>
                  <option value="changeAsc">Sort: losers</option>
                  <option value="funding">Sort: funding high</option>
                  <option value="new">Sort: newest</option>
                </select>
                <select value={onlyNew ? "1" : "0"} onChange={(e) => setOnlyNew(e.target.value === "1")}>
                  <option value="0">All listings</option>
                  <option value="1">New listings</option>
                </select>
              </div>
              <div className="controls" style={{ marginBottom: 12 }}>
                <button className="btn" type="button" onClick={() => loadListings()}>
                  Refresh listings
                </button>
                <span className="pill num">{listings.length} shown</span>
              </div>

              {selected ? (
                <div className="detail-layout" style={{ marginBottom: 14 }}>
                  <div className="card">
                    <CandlestickChart
                      key={`${selected.symbol}-${chartTf}`}
                      symbol={selected.symbol}
                      timeframe={chartTf}
                      onTimeframe={(next) => {
                        setChartTf(next);
                        if (TIMEFRAMES.includes(next as Timeframe)) analyzePair(selected.symbol, next as Timeframe);
                      }}
                      signal={selected}
                      interactive
                    />
                  </div>
                  <SignalCard signal={selected} defaultOpen={false} />
                </div>
              ) : selectedListing ? (
                <div className="card" style={{ marginBottom: 14 }}>
                  <CandlestickChart
                    key={`${selectedListing.symbol}-${chartTf}`}
                    symbol={selectedListing.symbol}
                    timeframe={chartTf}
                    onTimeframe={setChartTf}
                    signal={null}
                    interactive
                  />
                </div>
              ) : null}

              <div className="table-wrap listings-table">
                <table>
                  <thead>
                    <tr>
                      <th>Pair</th>
                      <th>Last</th>
                      <th>24h</th>
                      <th>Volume</th>
                      <th>Funding</th>
                      <th>Bias</th>
                      <th>Tags</th>
                    </tr>
                  </thead>
                  <tbody>
                    {listings.map((item) => (
                      <tr
                        key={item.symbol}
                        className="clickable"
                        onClick={() => {
                          setSelectedListing(item);
                          analyzePair(item.symbol, tf);
                        }}
                      >
                        <td>{item.symbol}</td>
                        <td className="num">{formatPrice(item.lastPrice, item.priceScale)}</td>
                        <td className={`num ${signedClass(item.change24h)}`}>{formatChangePct(item.change24h)}</td>
                        <td className="num">{formatCompact(item.amount24)}</td>
                        <td className={`num ${signedClass(item.fundingRate)}`}>{formatFunding(item.fundingRate)}</td>
                        <td>{item.bias ? <span className={`dir ${item.bias}`}>{item.bias}</span> : "—"}</td>
                        <td>{item.isNew ? "NEW" : item.isHot ? "HOT" : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="listing-cards">
                {listings.map((item) => (
                  <button
                    key={item.symbol}
                    className="card"
                    type="button"
                    onClick={() => {
                      setSelectedListing(item);
                      analyzePair(item.symbol, tf);
                    }}
                    style={{ textAlign: "left", color: "inherit", padding: 12 }}
                  >
                    <div className="card-head" style={{ padding: 0 }}>
                      <strong>{item.symbol}</strong>
                      <span className={`num ${signedClass(item.change24h)}`}>{formatChangePct(item.change24h)}</span>
                    </div>
                    <div className="num" style={{ color: "var(--muted)", marginTop: 6 }}>
                      {formatPrice(item.lastPrice, item.priceScale)} · Vol {formatCompact(item.amount24)} · Fund{" "}
                      {formatFunding(item.fundingRate)}
                      {item.bias ? ` · ${item.bias}` : ""}
                      {item.isNew ? " · NEW" : ""}
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}

          {view === "history" && paywall ? (
            <section className="phase3-panel">
              <h2>Subscription required</h2>
              <p>Result history is available while a paid subscription is active.</p>
              <button className="btn primary" type="button" onClick={() => setView("membership")}>
                Open membership
              </button>
            </section>
          ) : null}
          {view === "history" && !paywall && (
            <>
              <ResultSections sections={resultSections} counts={resultCounts} />
              <div className="toolbar">
                <div>
                  <h2>Complete Trade History</h2>
                  <p>Coin, side, entry, exit, TP/SL, leverage, immutable open/close times, duration, result, realized PnL, and fees from saved database rows.</p>
                </div>
                <div className="controls">
                  <button className="btn primary" type="button" disabled={checkingHits} onClick={() => checkLiveHits()}>
                    {checkingHits ? "Checking…" : "Check Live Hits"}
                  </button>
                  <button
                    className="btn"
                    type="button"
                    onClick={() => downloadText("UMAIR_FX-history.csv", historyToCsv(filteredHistory), "text/csv")}
                  >
                    Export CSV
                  </button>
                  <button
                    className="btn"
                    type="button"
                    onClick={() =>
                      downloadText("UMAIR_FX-history.json", JSON.stringify(filteredHistory, null, 2), "application/json")
                    }
                  >
                    Export JSON
                  </button>
                </div>
              </div>
              <div className="filter-pills">
                {(
                  [
                    ["all", `All (${historyCounts.all})`],
                    ["tp", `WIN (TP Hit) (${historyCounts.win})`],
                    ["sl", `LOSS (SL Hit) (${historyCounts.loss})`],
                    ["active", `Active (${historyCounts.active})`],
                    ["time", `Time Closed (${historyCounts.time})`],
                    ["LONG", "LONG"],
                    ["SHORT", "SHORT"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    className={`pill ${historyFilter === id ? "cached" : ""}`}
                    type="button"
                    onClick={() => setHistoryFilter(id)}
                  >
                    {label}
                  </button>
                ))}
                <input
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder="Search symbol"
                />
              </div>
              <TradeHistoryTable
                trades={filteredHistory.map((item) => {
                  const createdAt = item.createdAt || item.timestamp;
                  const durationMs = tradeDurationMs(createdAt, item.closedAt);
                  const closed = Boolean(item.closedAt) || ["SL_HIT", "TP3_HIT", "TP_HIT", "CLOSED", "TIME_CLOSE", "CANCELLED"].includes(String(item.status));
                  const finalResult =
                    item.status === "SL_HIT"
                      ? "LOSS"
                      : item.status === "TP3_HIT" || item.status === "TP_HIT"
                        ? "WIN"
                        : item.result === "WIN" || item.result === "LOSS"
                          ? item.result
                          : ["CLOSED", "TIME_CLOSE", "CANCELLED"].includes(String(item.status))
                            ? "CANCELLED"
                            : null;
                  return {
                    ...item,
                    createdAt,
                    durationLabel: durationMs == null ? "—" : formatDuration(durationMs),
                    feesPct: feeDragPct(item.leverage ?? 20, Number(feePct) || 0.1),
                    realizedPnlPct: closed ? item.leveragedPnlPct ?? 0 : null,
                    finalResult,
                    exitPrice: item.exitPrice ?? item.closePrice ?? null,
                    status: item.status,
                    result: item.result,
                    tp1HitAt: item.tp1HitAt,
                    tp2HitAt: item.tp2HitAt,
                    tp3HitAt: item.tp3HitAt,
                    slHitAt: item.slHitAt,
                    pnlPercent: item.pnlPercent,
                  };
                })}
              />
              {session?.role === "owner" ? (
                <div className="controls" style={{ marginTop: 12 }}>
                  {filteredHistory.map((item) => (
                    <button
                      key={`delete-${item.id}`}
                      className="btn"
                      type="button"
                      onClick={() => {
                        fetch(`/api/signals/${encodeURIComponent(item.id)}`, { method: "DELETE" })
                          .then(async (res) => {
                            const json = await readJson<{ error?: string }>(res);
                            if (!res.ok) throw new Error(json.error || "Could not delete signal");
                            await loadHistory();
                          })
                          .catch((err) => setError(err instanceof Error ? err.message : "Could not delete signal"));
                      }}
                    >
                      Delete {item.symbol}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          )}

          {view === "performance" && <PerformanceView feePct={feePct} />}
          {view === "alerts" && <AlertsView session={session} />}
          {view === "backtest" && <BacktestPanel />}
          {view === "calculator" && <RiskSuite session={session} selected={selected} />}

          <p className="disclaimer">
            <img className="footer-logo" src="/logo.png" alt="UMAIR_FX logo, the owner holding a phone" width={32} height={32} />
            No Financial Advice. UMAIR_FX signals are automated technical analysis of public MEXC Futures market data for informational purposes only
            and are not financial advice. Futures trading involves substantial risk of loss. Always verify live prices on
            MEXC before acting. Data status is labeled Live, Cached, or Fallback and is never silently replaced with
            synthetic prices.
          </p>
          </ErrorBoundary>
        </main>
      </div>

      {moreOpen ? (
        <div className="more-sheet">
          {(
            [
              ["whales", "Whale Tracker"],
              ["derivatives", "OI & Funding"],
              ["analyst", "Market Analyst"],
              ["intel", "Market Intel"],
              ["listings", "Listings"],
              ["performance", "Performance"],
              ["calculator", "Risk Suite"],
              ["alerts", "Alerts"],
              ["backtest", "Backtest"],
              ["stories", "Stories"],
              ["chat", "Chat"],
              ["membership", "Membership"],
              ["wallet", "Wallet"],
              ["admin", "Admin"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setView(id);
                setMoreOpen(false);
              }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              window.dispatchEvent(new Event(OPEN_SHARE_EVENT));
              setMoreOpen(false);
            }}
          >
            Share
          </button>
          <button
            type="button"
            onClick={() => {
              document.querySelector<HTMLButtonElement>(".install-btn")?.click();
              setMoreOpen(false);
            }}
          >
            Install App
          </button>
        </div>
      ) : null}
      <nav className="bottom-nav">
        {(
          [
            ["dashboard", "Home"],
            ["signals", "Signals"],
            ["scanner", "Scan"],
            ["charts", "Charts"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            className={view === id ? "active" : ""}
            onClick={() => {
              setView(id);
              setMoreOpen(false);
            }}
            type="button"
          >
            {label}
          </button>
        ))}
        <button
          type="button"
          className={view === "history" ? "active" : ""}
          onClick={() => {
            setView("history");
            setMoreOpen(false);
          }}
        >
          History
        </button>
        <button
          type="button"
          className={moreOpen || ["whales", "derivatives", "analyst", "intel", "listings", "performance", "calculator", "alerts", "backtest", "stories", "chat", "membership", "wallet", "admin"].includes(view) ? "active" : ""}
          onClick={() => setMoreOpen((open) => !open)}
        >
          More
        </button>
      </nav>
    </div>
  );
}
