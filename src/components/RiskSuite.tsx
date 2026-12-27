"use client";

import { useEffect, useMemo, useState } from "react";
import type { SessionUser } from "./AuthControls";
import { formatPrice, formatTime } from "@/lib/format";
import {
  DEFAULT_UI_LEVERAGE,
  LEVERAGE_OPTIONS,
  LEVERAGE_RISK_WARNING,
  clampLeverage,
  leverageSnapshot,
  positionSize,
  riskPercentage,
  riskToReward,
  stopLossFromRisk,
  takeProfitFromRr,
} from "@/lib/risk";
import type { Direction, Signal } from "@/lib/types";

type Guardrails = {
  maxDailyLossPct: number;
  maxOpenTrades: number;
  openTrades: number;
  todayRealizedPnlPct: number;
  todayLossPct: number;
  dailyLossBreached: boolean;
  openTradesBreached: boolean;
  dayKey: string;
};

type JournalEntry = {
  id: string;
  pair: string;
  side: Direction;
  entryPrice: number | null;
  exitPrice: number | null;
  tags: string[];
  lessons: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
};

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(res.ok ? "Unexpected server response" : `Request failed (${res.status})`);
  }
}

export default function RiskSuite({
  session,
  selected,
}: {
  session: SessionUser | null;
  selected: Signal | null;
}) {
  const [leverage, setLeverage] = useState(DEFAULT_UI_LEVERAGE);
  const [direction, setDirection] = useState<Direction>("LONG");
  const [entry, setEntry] = useState("100");
  const [target, setTarget] = useState("102");
  const [equity, setEquity] = useState("1000");
  const [riskPct, setRiskPct] = useState("1");
  const [riskAmount, setRiskAmount] = useState("10");
  const [sl, setSl] = useState("98");
  const [tp, setTp] = useState("104");
  const [qty, setQty] = useState("1");
  const [rr, setRr] = useState("2");
  const [guardrails, setGuardrails] = useState<Guardrails | null>(null);
  const [maxDailyLossPct, setMaxDailyLossPct] = useState("5");
  const [maxOpenTrades, setMaxOpenTrades] = useState("10");
  const [journal, setJournal] = useState<JournalEntry[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    pair: "BTC_USDT",
    side: "LONG" as Direction,
    entryPrice: "",
    exitPrice: "",
    tags: "",
    lessons: "",
    notes: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadJournal() {
    if (!session) {
      setJournal([]);
      return;
    }
    const res = await fetch("/api/journal", { cache: "no-store" });
    const json = await readJson<{ error?: string; entries?: JournalEntry[] }>(res);
    if (!res.ok) throw new Error(json.error || "Could not load journal");
    setJournal(json.entries || []);
  }

  useEffect(() => {
    let cancelled = false;
    fetch("/api/risk", { cache: "no-store" })
      .then((res) => readJson<{ error?: string; guardrails?: Guardrails }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (cancelled) return;
        if (!res.ok || !json.guardrails) throw new Error(json.error || "Could not load guardrails");
        setGuardrails(json.guardrails);
        setMaxDailyLossPct(String(json.guardrails.maxDailyLossPct));
        setMaxOpenTrades(String(json.guardrails.maxOpenTrades));
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load guardrails");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!session) {
      return () => {
        cancelled = true;
      };
    }
    fetch("/api/journal", { cache: "no-store" })
      .then((res) => readJson<{ error?: string; entries?: JournalEntry[] }>(res).then((json) => ({ res, json })))
      .then(({ res, json }) => {
        if (cancelled) return;
        if (!res.ok) throw new Error(json.error || "Could not load journal");
        setJournal(json.entries || []);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load journal");
      });
    return () => {
      cancelled = true;
    };
  }, [session]);

  const leverageOut = useMemo(() => {
    try {
      return leverageSnapshot({
        direction,
        entry: Number(entry),
        leverage,
        qty: Number(qty) || 1,
        target: Number(target),
      });
    } catch {
      return null;
    }
  }, [direction, entry, leverage, qty, target]);

  const riskPctOut = useMemo(() => {
    try {
      return riskPercentage(Number(equity), Number(riskAmount));
    } catch {
      return null;
    }
  }, [equity, riskAmount]);

  const positionOut = useMemo(() => {
    try {
      return positionSize({
        equity: Number(equity),
        riskPct: Number(riskPct),
        entry: Number(entry),
        sl: Number(sl),
        leverage,
        direction,
      });
    } catch {
      return null;
    }
  }, [equity, riskPct, entry, sl, leverage, direction]);

  const slOut = useMemo(() => {
    try {
      return stopLossFromRisk({
        entry: Number(entry),
        direction,
        riskAmount: Number(riskAmount),
        qty: Number(qty),
      });
    } catch {
      return null;
    }
  }, [entry, direction, riskAmount, qty]);

  const tpOut = useMemo(() => {
    try {
      return takeProfitFromRr({
        entry: Number(entry),
        sl: Number(sl),
        rr: Number(rr),
        direction,
      });
    } catch {
      return null;
    }
  }, [entry, sl, rr, direction]);

  const rrOut = useMemo(() => {
    try {
      return riskToReward({
        entry: Number(entry),
        sl: Number(sl),
        tp: Number(tp),
        direction,
      });
    } catch {
      return null;
    }
  }, [entry, sl, tp, direction]);

  async function saveGuardrails() {
    setError(null);
    const res = await fetch("/api/risk", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        maxDailyLossPct: Number(maxDailyLossPct),
        maxOpenTrades: Number(maxOpenTrades),
      }),
    });
    const json = await readJson<{ error?: string; guardrails?: Guardrails }>(res);
    if (!res.ok || !json.guardrails) throw new Error(json.error || "Could not save guardrails");
    setGuardrails(json.guardrails);
    setNotice("Risk guardrails saved.");
  }

  async function saveJournal() {
    setError(null);
    const payload = {
      pair: form.pair,
      side: form.side,
      entryPrice: form.entryPrice,
      exitPrice: form.exitPrice,
      tags: form.tags,
      lessons: form.lessons,
      notes: form.notes,
    };
    const res = await fetch(editingId ? `/api/journal/${encodeURIComponent(editingId)}` : "/api/journal", {
      method: editingId ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await readJson<{ error?: string }>(res);
    if (!res.ok) throw new Error(json.error || "Could not save journal entry");
    setEditingId(null);
    setForm({ pair: "BTC_USDT", side: "LONG", entryPrice: "", exitPrice: "", tags: "", lessons: "", notes: "" });
    await loadJournal();
    setNotice(editingId ? "Journal entry updated." : "Journal entry saved.");
  }

  return (
    <>
      <div className="toolbar">
        <div>
          <h2>20x Leverage & Risk Management</h2>
          <p>Calculators use the numbers you enter. Guardrail status is counted from saved Neon/Postgres trades.</p>
        </div>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
      {notice ? <p className="backtest-note">{notice}</p> : null}

      <div className="card risk-card">
        <h3>Leverage selector</h3>
        <p className="liq-warning">{LEVERAGE_RISK_WARNING}</p>
        <div className="leverage-row">
          {LEVERAGE_OPTIONS.map((value) => (
            <button
              key={value}
              type="button"
              className={`pill ${leverage === value ? "cached" : ""}`}
              onClick={() => setLeverage(clampLeverage(value))}
            >
              {value}X
            </button>
          ))}
        </div>
        <div className="calc-grid">
          <label>
            Side
            <select value={direction} onChange={(event) => setDirection(event.target.value as Direction)}>
              <option value="LONG">LONG</option>
              <option value="SHORT">SHORT</option>
            </select>
          </label>
          <label>
            Entry
            <input className="num" value={entry} onChange={(event) => setEntry(event.target.value)} />
          </label>
          <label>
            Quantity
            <input className="num" value={qty} onChange={(event) => setQty(event.target.value)} />
          </label>
          <label>
            Target
            <input className="num" value={target} onChange={(event) => setTarget(event.target.value)} />
          </label>
        </div>
        {selected ? (
          <button
            className="btn"
            type="button"
            onClick={() => {
              setDirection(selected.direction);
              setEntry(String(selected.entry));
              setSl(String(selected.sl));
              setTp(String(selected.tp2));
              setTarget(String(selected.tp2));
              setLeverage(clampLeverage(selected.leverage ?? 20));
            }}
          >
            Load last signal
          </button>
        ) : null}
        <div className="calc-out">
          <div className="stat"><span>Selected leverage</span><strong className="num">{leverage}X</strong></div>
          <div className="stat"><span>Liquidation price</span><strong className="num">{leverageOut ? formatPrice(leverageOut.liquidationPrice, 4) : "—"}</strong></div>
          <div className="stat"><span>Margin requirement</span><strong className="num">{leverageOut ? leverageOut.margin.toFixed(4) : "—"}</strong></div>
          <div className="stat"><span>Potential PnL</span><strong className={`num ${(leverageOut?.potentialPnl ?? 0) >= 0 ? "up" : "down"}`}>{leverageOut ? `${leverageOut.potentialPnl.toFixed(4)} · ${leverageOut.potentialPnlPct.toFixed(2)}%` : "—"}</strong></div>
        </div>
      </div>

      <div className="risk-grid">
        <div className="card risk-card">
          <h3>Risk percentage calculator</h3>
          <div className="calc-grid">
            <label>Account equity<input className="num" value={equity} onChange={(e) => setEquity(e.target.value)} /></label>
            <label>Risk amount<input className="num" value={riskAmount} onChange={(e) => setRiskAmount(e.target.value)} /></label>
          </div>
          <div className="stat"><span>Risk %</span><strong className="num">{riskPctOut == null ? "—" : `${riskPctOut.toFixed(2)}%`}</strong></div>
        </div>
        <div className="card risk-card">
          <h3>Position size calculator</h3>
          <p className="muted">Size uses current account equity, risk %, entry, and stop-loss. It is never automatically increased after losses. Leverage is capped at 20x.</p>
          <div className="calc-grid">
            <label>Risk %<input className="num" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} /></label>
            <label>Stop-loss<input className="num" value={sl} onChange={(e) => setSl(e.target.value)} /></label>
          </div>
          <div className="calc-out">
            <div className="stat"><span>Position size</span><strong className="num">{positionOut ? positionOut.qty.toFixed(6) : "—"}</strong></div>
            <div className="stat"><span>Required margin</span><strong className="num">{positionOut ? positionOut.margin.toFixed(4) : "—"}</strong></div>
            <div className="stat"><span>Max loss</span><strong className="num down">{positionOut ? positionOut.maxLoss.toFixed(4) : "—"}</strong></div>
            <div className="stat"><span>Est. liquidation</span><strong className="num">{positionOut ? formatPrice(positionOut.liquidationPrice, 4) : "—"}</strong></div>
          </div>
        </div>
        <div className="card risk-card">
          <h3>Stop-loss calculator</h3>
          <p className="muted">Uses entry, side, risk amount, and quantity.</p>
          <div className="stat"><span>Stop-loss price</span><strong className="num">{slOut ? formatPrice(slOut.sl, 4) : "—"}</strong></div>
          <div className="stat"><span>Stop distance</span><strong className="num">{slOut ? `${slOut.slPct.toFixed(2)}%` : "—"}</strong></div>
        </div>
        <div className="card risk-card">
          <h3>Take-profit calculator</h3>
          <label>Risk-to-reward<input className="num" value={rr} onChange={(e) => setRr(e.target.value)} /></label>
          <div className="stat"><span>Take-profit price</span><strong className="num up">{tpOut ? formatPrice(tpOut.tp, 4) : "—"}</strong></div>
        </div>
        <div className="card risk-card">
          <h3>Risk-to-reward calculator</h3>
          <label>Take profit<input className="num" value={tp} onChange={(e) => setTp(e.target.value)} /></label>
          <div className="stat"><span>R:R</span><strong className="num">{rrOut ? rrOut.rr.toFixed(2) : "—"}</strong></div>
        </div>
      </div>

      <div className="card risk-card">
        <h3>Persisted risk guardrails</h3>
        <p className="muted">Maximum Daily Loss and Maximum Open Trades are stored in the database. Current status is counted from saved trades for UTC day {guardrails?.dayKey ?? "—"}.</p>
        <div className="calc-grid">
          <label>
            Maximum Daily Loss %
            <input className="num" value={maxDailyLossPct} readOnly={session?.role !== "owner"} onChange={(e) => setMaxDailyLossPct(e.target.value)} />
          </label>
          <label>
            Maximum Open Trades
            <input className="num" value={maxOpenTrades} readOnly={session?.role !== "owner"} onChange={(e) => setMaxOpenTrades(e.target.value)} />
          </label>
        </div>
        {session?.role === "owner" ? (
          <button className="btn primary" type="button" onClick={() => saveGuardrails().catch((err) => setError(err instanceof Error ? err.message : "Could not save guardrails"))}>
            Save guardrails
          </button>
        ) : (
          <p className="backtest-note">Guardrails are visible to everyone. Only the owner can edit them.</p>
        )}
        <div className="calc-out">
          <div className="stat"><span>Open trades now</span><strong className="num">{guardrails?.openTrades ?? "—"} / {guardrails?.maxOpenTrades ?? "—"}</strong></div>
          <div className="stat"><span>Today realized PnL</span><strong className={`num ${(guardrails?.todayRealizedPnlPct ?? 0) >= 0 ? "up" : "down"}`}>{guardrails ? `${guardrails.todayRealizedPnlPct.toFixed(2)}%` : "—"}</strong></div>
          <div className="stat"><span>Today loss</span><strong className="num down">{guardrails ? `${guardrails.todayLossPct.toFixed(2)}%` : "—"}</strong></div>
          <div className="stat">
            <span>Status</span>
            <strong className={guardrails?.dailyLossBreached || guardrails?.openTradesBreached ? "down" : "up"}>
              {guardrails
                ? guardrails.dailyLossBreached || guardrails.openTradesBreached
                  ? "Guardrail breached"
                  : "Within limits"
                : "—"}
            </strong>
          </div>
        </div>
      </div>

      <div className="card risk-card">
        <h3>Trading journal</h3>
        {!session ? (
          <p className="muted">Sign in to add, edit, and keep personal journal notes in the database.</p>
        ) : (
          <>
            <div className="calc-grid">
              <label>Pair<input value={form.pair} onChange={(e) => setForm((prev) => ({ ...prev, pair: e.target.value }))} /></label>
              <label>
                Side
                <select value={form.side} onChange={(e) => setForm((prev) => ({ ...prev, side: e.target.value as Direction }))}>
                  <option value="LONG">LONG</option>
                  <option value="SHORT">SHORT</option>
                </select>
              </label>
              <label>Entry<input className="num" value={form.entryPrice} onChange={(e) => setForm((prev) => ({ ...prev, entryPrice: e.target.value }))} /></label>
              <label>Exit<input className="num" value={form.exitPrice} onChange={(e) => setForm((prev) => ({ ...prev, exitPrice: e.target.value }))} /></label>
              <label>Tags<input value={form.tags} onChange={(e) => setForm((prev) => ({ ...prev, tags: e.target.value }))} placeholder="breakout, funding" /></label>
            </div>
            <label className="journal-area">Lessons<textarea value={form.lessons} onChange={(e) => setForm((prev) => ({ ...prev, lessons: e.target.value }))} /></label>
            <label className="journal-area">Notes<textarea value={form.notes} onChange={(e) => setForm((prev) => ({ ...prev, notes: e.target.value }))} /></label>
            <div className="controls">
              <button className="btn primary" type="button" onClick={() => saveJournal().catch((err) => setError(err instanceof Error ? err.message : "Could not save journal"))}>
                {editingId ? "Update note" : "Add note"}
              </button>
              {editingId ? (
                <button className="btn" type="button" onClick={() => setEditingId(null)}>Cancel edit</button>
              ) : null}
            </div>
            <div className="journal-list">
              {(session ? journal : []).map((item) => (
                <div key={item.id} className="card journal-item">
                  <div className="card-head" style={{ padding: 0 }}>
                    <strong>{item.pair}</strong>
                    <span className={`dir ${item.side}`}>{item.side}</span>
                  </div>
                  <p className="muted">
                    {formatTime(item.createdAt)}
                    {item.entryPrice != null ? ` · Entry ${item.entryPrice}` : ""}
                    {item.exitPrice != null ? ` · Exit ${item.exitPrice}` : ""}
                    {item.tags.length ? ` · ${item.tags.join(", ")}` : ""}
                  </p>
                  {item.lessons ? <p>{item.lessons}</p> : null}
                  {item.notes ? <p className="muted">{item.notes}</p> : null}
                  <div className="controls">
                    <button
                      className="btn"
                      type="button"
                      onClick={() => {
                        setEditingId(item.id);
                        setForm({
                          pair: item.pair,
                          side: item.side,
                          entryPrice: item.entryPrice == null ? "" : String(item.entryPrice),
                          exitPrice: item.exitPrice == null ? "" : String(item.exitPrice),
                          tags: item.tags.join(", "),
                          lessons: item.lessons,
                          notes: item.notes,
                        });
                      }}
                    >
                      Edit
                    </button>
                    <button
                      className="btn"
                      type="button"
                      onClick={() => {
                        fetch(`/api/journal/${encodeURIComponent(item.id)}`, { method: "DELETE" })
                          .then(async (res) => {
                            const json = await readJson<{ error?: string }>(res);
                            if (!res.ok) throw new Error(json.error || "Could not delete journal entry");
                            await loadJournal();
                          })
                          .catch((err) => setError(err instanceof Error ? err.message : "Could not delete journal entry"));
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              ))}
              {session && !journal.length ? <p className="muted">No journal notes saved yet.</p> : null}
            </div>
          </>
        )}
      </div>
    </>
  );
}
