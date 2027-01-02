"use client";

import { formatPrice, formatTime } from "@/lib/format";

export type ResultSignal = {
  id: string;
  symbol: string;
  direction: string;
  entry: number;
  tp1: number;
  tp2: number;
  tp3: number;
  sl: number;
  createdAt?: string;
  timestamp?: string;
  finalResult?: string | null;
  status?: string;
};

const SECTIONS = [
  { id: "TP1", title: "TP1 hit", empty: "No signals have TP1 as their highest take-profit yet." },
  { id: "TP2", title: "TP2 hit", empty: "No signals have TP2 as their highest take-profit yet." },
  { id: "TP3", title: "TP3 hit", empty: "No signals have reached TP3 yet." },
  { id: "SL", title: "Stop loss only", empty: "No signals hit stop loss without a take-profit yet." },
] as const;

export default function ResultSections({
  sections,
  counts,
  collapsible = false,
}: {
  sections: Record<"TP1" | "TP2" | "TP3" | "SL", ResultSignal[]>;
  counts?: Partial<Record<"TP1" | "TP2" | "TP3" | "SL", number>>;
  collapsible?: boolean;
}) {
  return (
    <div className="result-sections">
      <p className="muted">
        Each signal is stored permanently and classified by the highest take-profit reached. A later stop after TP1 or TP2
        stays in that TP section. The stop-loss section only includes trades that never reached a take-profit.
      </p>
      {SECTIONS.map((section) => {
        const rows = sections[section.id];
        const count = Math.max(counts?.[section.id] ?? 0, rows.length);
        const body = rows.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Coin</th>
                  <th>Entry</th>
                  <th>TP1</th>
                  <th>TP2</th>
                  <th>TP3</th>
                  <th>SL</th>
                  <th>Time</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((signal) => (
                  <tr key={signal.id}>
                    <td>
                      {signal.symbol} · {signal.direction}
                    </td>
                    <td className="num">{formatPrice(signal.entry)}</td>
                    <td className="num">{formatPrice(signal.tp1)}</td>
                    <td className="num">{formatPrice(signal.tp2)}</td>
                    <td className="num">{formatPrice(signal.tp3)}</td>
                    <td className="num">{formatPrice(signal.sl)}</td>
                    <td>{formatTime(signal.createdAt || signal.timestamp || "")}</td>
                    <td>{signal.finalResult || section.id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty">{section.empty}</div>
        );
        if (!collapsible) {
          return (
            <section key={section.id} className="result-section">
              <header>
                <h3>{section.title}</h3>
                <span className="num">{count}</span>
              </header>
              {body}
            </section>
          );
        }
        return (
          <details key={section.id} className="result-section signal-board-section">
            <summary>
              <h3>{section.title}</h3>
              <span className="num">{count}</span>
            </summary>
            {body}
          </details>
        );
      })}
    </div>
  );
}
