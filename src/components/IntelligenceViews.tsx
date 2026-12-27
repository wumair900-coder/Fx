"use client";

import DataBadge from "./DataBadge";
import { formatChangePct, formatCompact, formatFunding, formatPrice, formatTime, signedClass } from "@/lib/format";
import type {
  AnalystReport,
  DashboardSnapshot,
  DerivativesSnapshot,
  ScannerRow,
  ScannerSnapshot,
  WhaleSnapshot,
} from "@/lib/types";

function ScannerTable({
  title,
  rows,
  onOpen,
}: {
  title: string;
  rows: ScannerRow[];
  onOpen: (symbol: string) => void;
}) {
  return (
    <div className="card intel-card">
      <h3>{title}</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Pair</th>
              <th>Last</th>
              <th>24h</th>
              <th>Volume</th>
              <th>Range</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${title}-${row.symbol}`} className="clickable" onClick={() => onOpen(row.symbol)}>
                <td>{row.symbol}</td>
                <td className="num">{formatPrice(row.lastPrice, row.priceScale)}</td>
                <td className={`num ${signedClass(row.change24h)}`}>{formatChangePct(row.change24h)}</td>
                <td className="num">{formatCompact(row.amount24)}</td>
                <td className="num">{row.rangePct.toFixed(2)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="intel-cards">
        {rows.map((row) => (
          <button key={`${title}-card-${row.symbol}`} className="card" type="button" onClick={() => onOpen(row.symbol)}>
            <strong>{row.symbol}</strong>
            <span className={`num ${signedClass(row.change24h)}`}>{formatChangePct(row.change24h)}</span>
            <div className="num muted">
              {formatPrice(row.lastPrice, row.priceScale)} · Vol {formatCompact(row.amount24)}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

export function DashboardView({
  dashboard,
  onOpen,
}: {
  dashboard: DashboardSnapshot | null;
  onOpen: (symbol: string) => void;
}) {
  if (!dashboard) return <div className="loading">Loading live dashboard from MEXC and saved signals…</div>;
  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Overview Dashboard</h2>
          <p>Live MEXC prices, saved signal results, and labeled alerts. Nothing here is a profit guarantee.</p>
        </div>
        <DataBadge stamp={dashboard.stamp} />
      </div>
      <section className="dash-grid">
        <div className="stat"><span>Total Active Signals</span><strong className="num">{dashboard.totalActiveSignals}</strong></div>
        <div className="stat"><span>Active LONG</span><strong className="num up">{dashboard.activeLong}</strong></div>
        <div className="stat"><span>Active SHORT</span><strong className="num down">{dashboard.activeShort}</strong></div>
        <div className="stat"><span>TP Hits</span><strong className="num up">{dashboard.tpHits}</strong></div>
        <div className="stat"><span>SL Hits</span><strong className="num down">{dashboard.slHits}</strong></div>
        <div className="stat"><span>Win Rate</span><strong className="num">{(dashboard.winRate * 100).toFixed(1)}%</strong></div>
        <div className="stat"><span>Live BTC</span><strong className="num">{dashboard.btcPrice ? formatPrice(dashboard.btcPrice, 1) : "—"}</strong></div>
        <div className="stat"><span>Live ETH</span><strong className="num">{dashboard.ethPrice ? formatPrice(dashboard.ethPrice, 2) : "—"}</strong></div>
        <div className="stat">
          <span>Market Sentiment</span>
          <strong className="num">
            {(dashboard.sentiment.bullishRatio * 100).toFixed(1)}% green
            {dashboard.sentiment.longPct != null ? ` · taker long ${dashboard.sentiment.longPct.toFixed(1)}%` : ""}
          </strong>
        </div>
      </section>
      <DataBadge stamp={dashboard.sentiment.stamp} />
      <div className="intel-split">
        <div className="card intel-card">
          <h3>Top Volume Coins</h3>
          {dashboard.topVolume.map((row) => (
            <button key={row.symbol} className="intel-row" type="button" onClick={() => onOpen(row.symbol)}>
              <span>{row.symbol}</span>
              <span className="num">{formatCompact(row.amount24)}</span>
            </button>
          ))}
        </div>
        <div className="card intel-card">
          <h3>Top Performing Signals</h3>
          {dashboard.topPerforming.length ? dashboard.topPerforming.map((row) => (
            <div key={row.id} className="intel-row">
              <span>{row.symbol} {row.direction}</span>
              <span className={`num ${row.pnlPercent >= 0 ? "up" : "down"}`}>{row.pnlPercent.toFixed(2)}%</span>
            </div>
          )) : <p className="muted">No saved signals yet.</p>}
        </div>
        <div className="card intel-card">
          <h3>Whale Activity</h3>
          {dashboard.whaleActivity.length ? dashboard.whaleActivity.map((alert) => (
            <div key={alert.id} className="intel-alert">
              <strong>{alert.title}</strong>
              <p>{alert.detail}</p>
              <DataBadge stamp={alert.stamp} />
            </div>
          )) : <p className="muted">No whale prints in the latest MEXC deal sample.</p>}
        </div>
        <div className="card intel-card">
          <h3>Recent Alerts</h3>
          {dashboard.recentAlerts.length ? dashboard.recentAlerts.map((alert) => (
            <div key={alert.id} className="intel-alert">
              <strong>{alert.title}</strong>
              <p>{alert.detail}</p>
              <DataBadge stamp={alert.stamp} />
            </div>
          )) : <p className="muted">No alerts on this refresh.</p>}
        </div>
      </div>
      <p className="muted">Updated {formatTime(dashboard.lastUpdated)}</p>
    </>
  );
}

export function ScannerView({
  scanner,
  onOpen,
}: {
  scanner: ScannerSnapshot | null;
  onOpen: (symbol: string) => void;
}) {
  if (!scanner) return <div className="loading">Scanning all MEXC USDT perpetuals…</div>;
  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Live Futures Market Scanner</h2>
          <p>
            {scanner.pairsDetected} pairs detected · {scanner.usdtPerpetuals} USDT perpetuals. Click a coin to open its chart.
          </p>
        </div>
        <DataBadge stamp={scanner.stamp} />
      </div>
      <div className="intel-split">
        <ScannerTable title="High-volume coins" rows={scanner.highVolume} onOpen={onOpen} />
        <ScannerTable title="Unusual volume spikes" rows={scanner.volumeSpikes} onOpen={onOpen} />
        <ScannerTable title="Top gainers" rows={scanner.topGainers} onOpen={onOpen} />
        <ScannerTable title="Top losers" rows={scanner.topLosers} onOpen={onOpen} />
        <ScannerTable title="Sudden price movements" rows={scanner.suddenMoves} onOpen={onOpen} />
        <ScannerTable title="Market volatility" rows={scanner.volatility} onOpen={onOpen} />
      </div>
    </>
  );
}

export function WhaleView({ whales }: { whales: WhaleSnapshot | null }) {
  if (!whales) return <div className="loading">Loading MEXC deals, depth, and inferred liquidity events…</div>;
  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Smart Money & Whale Tracker</h2>
          <p>Large deals and taker flow come from MEXC. Accumulation, stop hunts, and sweeps are inferred and labeled.</p>
        </div>
        <DataBadge stamp={whales.stamp} />
      </div>
      <div className="intel-list">
        {whales.alerts.length ? whales.alerts.map((alert) => (
          <article key={alert.id} className="card intel-card">
            <div className="card-head">
              <strong>{alert.title}</strong>
              <span className={`dir ${alert.side === "sell" ? "SHORT" : "LONG"}`}>{alert.side.toUpperCase()}</span>
            </div>
            <p>{alert.detail}</p>
            <DataBadge stamp={alert.stamp} />
          </article>
        )) : <div className="empty">No whale alerts in the current MEXC sample. Alerts are never invented.</div>}
      </div>
    </>
  );
}

export function DerivativesView({ derivatives }: { derivatives: DerivativesSnapshot | null }) {
  if (!derivatives) return <div className="loading">Loading open interest, funding, and taker sentiment…</div>;
  return (
    <>
      <div className="toolbar">
        <div>
          <h2>Open Interest, Funding & Sentiment</h2>
          <p>holdVol and fundingRate are MEXC exchange fields. Liquidation zones and squeeze risk are estimated.</p>
        </div>
        <div className="badge-stack">
          <DataBadge stamp={derivatives.oiStamp} />
          <DataBadge stamp={derivatives.fundingStamp} />
        </div>
      </div>
      <div className="table-wrap listings-table">
        <table>
          <thead>
            <tr>
              <th>Pair</th>
              <th>OI holdVol</th>
              <th>OI change</th>
              <th>Funding</th>
              <th>Long / Short</th>
              <th>Squeeze</th>
            </tr>
          </thead>
          <tbody>
            {derivatives.rows.map((row) => (
              <tr key={row.symbol}>
                <td>{row.symbol}</td>
                <td className="num">{formatCompact(row.holdVol)}</td>
                <td className={`num ${signedClass(row.holdVolChangePct ?? 0)}`}>
                  {row.holdVolChangePct == null ? "Waiting for next OI snapshot" : `${row.holdVolChangePct.toFixed(2)}%`}
                </td>
                <td className={`num ${signedClass(row.fundingRate)}`}>{formatFunding(row.fundingRate)}</td>
                <td className="num">
                  {row.longPct == null ? "—" : `${row.longPct.toFixed(1)}% / ${row.shortPct?.toFixed(1)}%`}
                </td>
                <td>{row.squeeze ? row.squeeze.replaceAll("_", " ") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="intel-list">
        {derivatives.rows.map((row) => (
          <article key={`card-${row.symbol}`} className="card intel-card">
            <div className="card-head">
              <strong>{row.symbol}</strong>
              <span className={`num ${signedClass(row.fundingRate)}`}>{formatFunding(row.fundingRate)}</span>
            </div>
            <p className="num muted">
              OI {formatCompact(row.holdVol)}
                  {row.holdVolChangePct != null ? ` · Δ ${row.holdVolChangePct.toFixed(2)}%` : " · OI change pending"}
              {row.longPct != null ? ` · Long ${row.longPct.toFixed(1)}% / Short ${row.shortPct?.toFixed(1)}%` : " · Taker sentiment unavailable"}
            </p>
            <DataBadge stamp={row.sentimentStamp} />
            <p className="muted">Estimated liquidation zones</p>
            <div className="zone-row">
              {row.liquidationZones.map((zone) => (
                <span key={zone.leverage} className="activity-badge">
                  {zone.leverage}x L {formatPrice(zone.longLiq, 2)} / S {formatPrice(zone.shortLiq, 2)}
                </span>
              ))}
            </div>
            {row.squeezeNote ? <p>{row.squeezeNote}</p> : null}
            <DataBadge
              stamp={{
                kind: "inferred",
                source: "Estimated liquidation clusters from price and leverage",
                fetchedAt: derivatives.lastUpdated,
              }}
            />
          </article>
        ))}
      </div>
    </>
  );
}

export function AnalystView({
  analyst,
  signalNotes,
}: {
  analyst: AnalystReport | null;
  signalNotes: Array<{ symbol: string; analysis?: string; reasons: string[] }>;
}) {
  if (!analyst) return <div className="loading">Building the BTC/ETH market analyst report from MEXC candles…</div>;
  return (
    <>
      <div className="toolbar">
        <div>
          <h2>AI Market Analyst</h2>
          <p>Rule-based reading of live MEXC BTC, ETH, and altcoin breadth. Scenarios are not trade guarantees.</p>
        </div>
        <DataBadge stamp={analyst.stamp} />
      </div>
      <section className="dash-grid">
        <div className="stat"><span>BTC</span><strong className="num">{formatPrice(analyst.btc.lastPrice, 1)} · {analyst.btc.trend}</strong></div>
        <div className="stat"><span>ETH</span><strong className="num">{formatPrice(analyst.eth.lastPrice, 2)} · {analyst.eth.trend}</strong></div>
        <div className="stat"><span>Crypto direction</span><strong>{analyst.cryptoDirection}</strong></div>
        <div className="stat"><span>BTC-ETH correlation</span><strong className="num">{analyst.btcAltCorrelation == null ? "—" : analyst.btcAltCorrelation.toFixed(2)}</strong></div>
      </section>
      <div className="card intel-card">
        <p>{analyst.altcoinCondition}</p>
        <p>{analyst.correlationNote}</p>
        <p>{analyst.structure}</p>
        <p>{analyst.volumeConfirmation}</p>
        {analyst.reversal ? <p>{analyst.reversal}</p> : null}
        {analyst.breakout ? <p>{analyst.breakout}</p> : null}
        <p><strong>Bullish scenario.</strong> {analyst.bullishScenario}</p>
        <p><strong>Bearish scenario.</strong> {analyst.bearishScenario}</p>
      </div>
      <div className="intel-list">
        {signalNotes.map((note) => (
          <article key={note.symbol} className="card intel-card">
            <strong>{note.symbol} signal reasoning</strong>
            <p>{note.analysis || note.reasons.join(". ")}</p>
          </article>
        ))}
      </div>
    </>
  );
}
