"use client";

import { useEffect, useState } from "react";
import OutcomeBadge from "./OutcomeBadge";
import { formatPrice, formatTime } from "@/lib/format";
import { formatLeveragedPnl } from "@/lib/leverage";

type BucketStats = {
  key: string;
  signals: number;
  wins: number;
  losses: number;
  cancelled: number;
  winRate: number;
  avgPnl: number;
  avgRr: number;
};

type PeriodStats = {
  period: string;
  signals: number;
  tpHits: number;
  slHits: number;
  cancelled: number;
  winRate: number;
  avgPnl: number;
};

type PerformanceReport = {
  totalSignals: number;
  tpHits: number;
  tp1Hits: number;
  tp2Hits: number;
  tp3Hits: number;
  slHits: number;
  cancelled: number;
  closedTrades: number;
  winRate: number;
  avgProfit: number;
  avgLoss: number;
  avgPnl: number;
  avgRr: number;
  byCoin: BucketStats[];
  byTimeframe: BucketStats[];
  daily: PeriodStats[];
  weekly: PeriodStats[];
  monthly: PeriodStats[];
};

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(res.ok ? "Unexpected server response" : `Request failed (${res.status})`);
  }
}

function pct(value: number) {
  return `${(value * 100).toFixed(1)}%`;
}

export default function PerformanceView({ feePct }: { feePct: string }) {
  const [report, setReport] = useState<PerformanceReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<"daily" | "weekly" | "monthly">("daily");

  useEffect(() => {
    fetch(`/api/performance?fee=${encodeURIComponent(feePct)}`, { cache: "no-store" })
      .then((res) => readJson<{ error?: string; report?: PerformanceReport }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (!res.ok || !json.report) throw new Error(json.error || "Performance unavailable");
        setReport(json.report);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Performance unavailable"));
  }, [feePct]);

  if (error) return <div className="error-banner">{error}</div>;
  if (!report) return <div className="loading">Loading signal performance from saved database rows…</div>;

  const periods = period === "daily" ? report.daily : period === "weekly" ? report.weekly : report.monthly;

  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Signal Performance Tracker</h2>
          <p>Every figure is computed from saved Neon/Postgres signal rows. Win rate = closed WIN / total closed trades. Open and cancelled signals are excluded, and each signal id is counted once. TP and SL still follow recorded-candle hit rules.</p>
        </div>
      </div>
      <section className="analytics-bar performance-bar">
        <div className="stat"><span>Total signals</span><strong className="num">{report.totalSignals}</strong></div>
        <div className="stat"><span>TP hits</span><strong className="num up">{report.tpHits}<small> TP1 {report.tp1Hits} · TP2 {report.tp2Hits} · TP3 {report.tp3Hits}</small></strong></div>
        <div className="stat"><span>SL hits</span><strong className="num down">{report.slHits}</strong></div>
        <div className="stat"><span>Cancelled</span><strong className="num">{report.cancelled}</strong></div>
        <div className="stat"><span>Closed trades</span><strong className="num">{report.closedTrades}</strong></div>
        <div className="stat"><span>Win rate</span><strong className="num">{pct(report.winRate)}</strong><small> closed WIN / closed trades</small></div>
        <div className="stat"><span>Average PnL</span><strong className={`num ${report.avgPnl >= 0 ? "up" : "down"}`}>{formatLeveragedPnl(report.avgPnl)}</strong></div>
        <div className="stat"><span>Average profit</span><strong className="num up">{formatLeveragedPnl(report.avgProfit)}</strong></div>
        <div className="stat"><span>Average loss</span><strong className="num down">{formatLeveragedPnl(report.avgLoss)}</strong></div>
        <div className="stat"><span>Average R:R</span><strong className="num">{report.avgRr.toFixed(2)}</strong></div>
      </section>

      <div className="card risk-card">
        <h3>Performance by coin</h3>
        <BucketTable rows={report.byCoin} label="Coin" />
      </div>
      <div className="card risk-card">
        <h3>Performance by timeframe</h3>
        <BucketTable rows={report.byTimeframe} label="Timeframe" />
      </div>
      <div className="card risk-card">
        <div className="toolbar">
          <h3>Daily / Weekly / Monthly statistics</h3>
          <div className="tf">
            {(["daily", "weekly", "monthly"] as const).map((item) => (
              <button key={item} type="button" className={period === item ? "active" : ""} onClick={() => setPeriod(item)}>
                {item}
              </button>
            ))}
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Period</th>
                <th>Signals</th>
                <th>TP hits</th>
                <th>SL hits</th>
                <th>Cancelled</th>
                <th>Win rate</th>
                <th>Avg PnL</th>
              </tr>
            </thead>
            <tbody>
              {periods.map((row) => (
                <tr key={row.period}>
                  <td>{row.period}</td>
                  <td className="num">{row.signals}</td>
                  <td className="num up">{row.tpHits}</td>
                  <td className="num down">{row.slHits}</td>
                  <td className="num">{row.cancelled}</td>
                  <td className="num">{pct(row.winRate)}</td>
                  <td className={`num ${row.avgPnl >= 0 ? "up" : "down"}`}>{formatLeveragedPnl(row.avgPnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!periods.length ? <p className="muted">No saved signals in this period yet.</p> : null}
      </div>
    </>
  );
}

function BucketTable({
  rows,
  label,
}: {
  rows: BucketStats[];
  label: string;
}) {
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>{label}</th>
              <th>Signals</th>
              <th>Wins</th>
              <th>Losses</th>
              <th>Cancelled</th>
              <th>Win rate</th>
              <th>Avg PnL</th>
              <th>Avg R:R</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key}>
                <td>{row.key}</td>
                <td className="num">{row.signals}</td>
                <td className="num up">{row.wins}</td>
                <td className="num down">{row.losses}</td>
                <td className="num">{row.cancelled}</td>
                <td className="num">{pct(row.winRate)}</td>
                <td className={`num ${row.avgPnl >= 0 ? "up" : "down"}`}>{formatLeveragedPnl(row.avgPnl)}</td>
                <td className="num">{row.avgRr.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="history-cards performance-cards">
        {rows.map((row) => (
          <div key={row.key} className="card" style={{ padding: 12 }}>
            <strong>{row.key}</strong>
            <p className="muted">
              {row.signals} signals · {row.wins} wins · {row.losses} losses · {pct(row.winRate)} · {formatLeveragedPnl(row.avgPnl)}
            </p>
          </div>
        ))}
      </div>
      {!rows.length ? <p className="muted">No saved rows yet.</p> : null}
    </>
  );
}

export function TradeHistoryTable({
  trades,
}: {
  trades: Array<{
    id: string;
    symbol: string;
    direction: string;
    entry: number;
    exitPrice?: number | null;
    closePrice?: number | null;
    tp1: number;
    tp2: number;
    tp3: number;
    sl: number;
    leverage?: number;
    createdAt?: string;
    timestamp: string;
    closedAt?: string | null;
    durationLabel?: string;
    finalResult?: string | null;
    result?: string | null;
    realizedPnlPct?: number | null;
    leveragedPnlPct?: number;
    feesPct?: number;
    priceScale: number;
    status?: string | null;
    tp1HitAt?: string | null;
    tp2HitAt?: string | null;
    tp3HitAt?: string | null;
    slHitAt?: string | null;
    pnlPercent?: number | null;
  }>;
}) {
  return (
    <>
      <div className="table-wrap history-table">
        <table>
          <thead>
            <tr>
              <th>Coin</th>
              <th>Side</th>
              <th>Entry</th>
              <th>Exit</th>
              <th>TP / SL</th>
              <th>Leverage</th>
              <th>Opening date & time</th>
              <th>Closing date & time</th>
              <th>Duration</th>
              <th>Result</th>
              <th>Realized PnL</th>
              <th>Fees</th>
            </tr>
          </thead>
          <tbody>
            {trades.map((item) => (
              <tr key={item.id}>
                <td>{item.symbol}</td>
                <td><span className={`dir ${item.direction}`}>{item.direction}</span></td>
                <td className="num">{formatPrice(item.entry, item.priceScale)}</td>
                <td className="num">{item.exitPrice || item.closePrice ? formatPrice(item.exitPrice ?? item.closePrice ?? 0, item.priceScale) : "—"}</td>
                <td>
                  TP {formatPrice(item.tp1, item.priceScale)} / {formatPrice(item.tp2, item.priceScale)} / {formatPrice(item.tp3, item.priceScale)}
                  <div className="muted">SL {formatPrice(item.sl, item.priceScale)}</div>
                </td>
                <td className="num">{item.leverage ?? 20}x</td>
                <td className="num">{formatTime(item.createdAt || item.timestamp)}</td>
                <td className="num">{item.closedAt ? formatTime(item.closedAt) : "—"}</td>
                <td className="num">{item.durationLabel ?? "—"}</td>
                <td>
                  <OutcomeBadge signal={item} />
                </td>
                <td className={`num ${(item.realizedPnlPct ?? item.leveragedPnlPct ?? 0) >= 0 ? "up" : "down"}`}>
                  {item.realizedPnlPct == null && !item.closedAt ? "—" : formatLeveragedPnl(item.realizedPnlPct ?? item.leveragedPnlPct ?? 0)}
                </td>
                <td className="num">{item.feesPct == null ? "—" : `${item.feesPct.toFixed(2)}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="history-cards">
        {trades.map((item) => {
          const pnl = item.realizedPnlPct ?? item.leveragedPnlPct ?? 0;
          return (
            <div key={item.id} className="card history-result-card">
              <div className="history-result-head">
                <div>
                  <strong>{item.symbol.replace("_", "")}</strong>
                  <span className={`dir ${item.direction}`}>{item.direction}</span>
                </div>
                <OutcomeBadge signal={item} large />
              </div>
              <div className={`num history-result-pnl ${pnl >= 0 ? "up" : "down"}`}>
                {formatLeveragedPnl(pnl)}
              </div>
              <div className="history-result-grid">
                <span>Entry <strong className="num">{formatPrice(item.entry, item.priceScale)}</strong></span>
                <span>Exit <strong className="num">{item.exitPrice || item.closePrice ? formatPrice(item.exitPrice ?? item.closePrice ?? 0, item.priceScale) : "—"}</strong></span>
                <span>TP1 <strong className="num up">{formatPrice(item.tp1, item.priceScale)}</strong></span>
                <span>SL <strong className="num down">{formatPrice(item.sl, item.priceScale)}</strong></span>
              </div>
              <p className="muted">
                TP {formatPrice(item.tp1, item.priceScale)} / {formatPrice(item.tp2, item.priceScale)} / {formatPrice(item.tp3, item.priceScale)}
                {" · "}{item.leverage ?? 20}x
                {item.feesPct != null ? ` · Fees ${item.feesPct.toFixed(2)}%` : ""}
              </p>
              <p className="muted">
                Opened {formatTime(item.createdAt || item.timestamp)}
                {item.closedAt ? ` · Closed ${formatTime(item.closedAt)}` : ""}
                {item.durationLabel ? ` · ${item.durationLabel}` : ""}
              </p>
            </div>
          );
        })}
      </div>
    </>
  );
}
