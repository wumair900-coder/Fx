"use client";

import { useState } from "react";
import { formatLeveragedPnl } from "@/lib/leverage";
import { formatPrice, formatTime } from "@/lib/format";

type Trade = {
  entryTime: string;
  closeTime: string;
  side: string;
  entry: number;
  exit: number;
  result: "WIN" | "LOSS";
  leveragedPnlPct: number;
};

type BacktestResponse = {
  error?: string;
  symbol: string;
  timeframe: string;
  days: number;
  candlesAnalyzed: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRate: number;
  tp1Hits: number;
  tp2Hits: number;
  tp3Hits: number;
  slHits: number;
  netLeveragedPnlPct: number;
  maxDrawdownPct: number;
  profitFactor: number | null;
  feePct: number;
  leverage: number;
  disclaimer: string;
  factorNote: string;
  volumeNote: string;
  trades: Trade[];
};

export default function BacktestPanel() {
  const [symbol, setSymbol] = useState("BTC_USDT");
  const [tf, setTf] = useState<"15m" | "1h" | "4h">("1h");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BacktestResponse | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const pair = symbol.trim().toUpperCase().replace("/", "_");
      const normalized = pair.endsWith("_USDT") ? pair : `${pair.replace("USDT", "")}_USDT`;
      const res = await fetch(`/api/backtest?symbol=${encodeURIComponent(normalized)}&tf=${tf}`, { cache: "no-store" });
      const json = (await res.json()) as BacktestResponse;
      if (!res.ok) throw new Error(json.error || "Backtest failed");
      setResult(json);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Backtest failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Backtest (90d)</h2>
          <p>Walk-forward test on real MEXC closed candles. Historical depth and deal flow are not available.</p>
        </div>
      </div>
      <div className="card backtest-controls">
        <label>
          Pair
          <input value={symbol} onChange={(event) => setSymbol(event.target.value)} placeholder="BTC_USDT" />
        </label>
        <div className="controls">
          {(["BTC_USDT", "ETH_USDT", "SOL_USDT"] as const).map((pair) => (
            <button key={pair} className="btn" type="button" onClick={() => setSymbol(pair)}>
              {pair}
            </button>
          ))}
        </div>
        <label>
          Timeframe
          <select value={tf} onChange={(event) => setTf(event.target.value as "15m" | "1h" | "4h")}>
            <option value="15m">15m</option>
            <option value="1h">1h</option>
            <option value="4h">4h</option>
          </select>
        </label>
        <button className="btn primary" type="button" onClick={() => run()} disabled={busy}>
          {busy ? "Running…" : "Run 90-Day Backtest"}
        </button>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
      {result ? (
        <>
          <p className="paper-notice">{result.disclaimer}</p>
          <p className="backtest-note">{result.factorNote}</p>
          <p className="backtest-note">{result.volumeNote}</p>
          <section className="analytics-bar backtest-stats">
            <div className="stat"><span>Trades</span><strong className="num">{result.totalTrades}</strong></div>
            <div className="stat"><span>Win rate</span><strong className="num">{(result.winRate * 100).toFixed(1)}%</strong></div>
            <div className="stat"><span>Wins / Losses</span><strong className="num">{result.wins} / {result.losses}</strong></div>
            <div className="stat"><span>Net leveraged PnL</span><strong className={`num ${result.netLeveragedPnlPct >= 0 ? "up" : "down"}`}>{formatLeveragedPnl(result.netLeveragedPnlPct)}</strong></div>
            <div className="stat"><span>Max drawdown</span><strong className="num">{result.maxDrawdownPct.toFixed(2)} pts</strong></div>
            <div className="stat"><span>Profit factor</span><strong className="num">{result.profitFactor == null ? "—" : result.profitFactor.toFixed(2)}</strong></div>
          </section>
          <p className="backtest-note">
            {result.symbol} · {result.timeframe} · {result.days} days · {result.candlesAnalyzed} closed candles · {result.leverage}x · fee {result.feePct}% · TP1 hits {result.tp1Hits} · TP2 hits {result.tp2Hits} · TP3 hits {result.tp3Hits} · SL hits {result.slHits}. Max drawdown is the largest drop in cumulative leveraged PnL percentage points. TP1 and TP2 hits include trades that later reached a higher target or stop.
          </p>
          <div className="backtest-cards">
            {result.trades.map((trade) => (
              <article className="card backtest-trade" key={`card-${trade.entryTime}-${trade.closeTime}`}>
                <div className="backtest-trade-top">
                  <strong>{trade.side}</strong>
                  <span className={`status-badge ${trade.result === "WIN" ? "status-tp3_hit" : "status-sl_hit"}`}>{trade.result}</span>
                  <span className={`num ${trade.leveragedPnlPct >= 0 ? "up" : "down"}`}>{formatLeveragedPnl(trade.leveragedPnlPct)}</span>
                </div>
                <p className="num">Entry {formatTime(trade.entryTime)} · {formatPrice(trade.entry, 4)}</p>
                <p className="num">Close {formatTime(trade.closeTime)} · {formatPrice(trade.exit, 4)}</p>
              </article>
            ))}
          </div>
          <div className="table-wrap backtest-table">
            <table>
              <thead>
                <tr>
                  <th>Entry UTC</th>
                  <th>Close UTC</th>
                  <th>Side</th>
                  <th>Entry</th>
                  <th>Exit</th>
                  <th>Result</th>
                  <th>Lev PnL</th>
                </tr>
              </thead>
              <tbody>
                {result.trades.map((trade) => (
                  <tr key={`${trade.entryTime}-${trade.closeTime}`}>
                    <td className="num">{formatTime(trade.entryTime)}</td>
                    <td className="num">{formatTime(trade.closeTime)}</td>
                    <td>{trade.side}</td>
                    <td className="num">{formatPrice(trade.entry, 4)}</td>
                    <td className="num">{formatPrice(trade.exit, 4)}</td>
                    <td><span className={`status-badge ${trade.result === "WIN" ? "status-tp3_hit" : "status-sl_hit"}`}>{trade.result}</span></td>
                    <td className={`num ${trade.leveragedPnlPct >= 0 ? "up" : "down"}`}>{formatLeveragedPnl(trade.leveragedPnlPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}
    </>
  );
}
