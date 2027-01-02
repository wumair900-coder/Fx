"use client";

import { useEffect, useState } from "react";
import type { SessionUser } from "./AuthControls";
import { formatKsaDateTime } from "@/lib/ksaTime";

type Wallet = {
  balance: number;
  currency: string;
  ledger: Array<{
    id: string;
    kind: string;
    amountUsdt: number;
    balanceAfter: number;
    note: string | null;
    createdAt: string | null;
  }>;
  withdrawals: Array<{
    id: string;
    amountUsdt: number;
    network: string;
    address: string;
    status: string;
    txId: string | null;
    createdAt: string | null;
  }>;
};

export default function WalletPanel({ session }: { session: SessionUser | null }) {
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [network, setNetwork] = useState("TRC20");
  const [address, setAddress] = useState("");
  const [preview, setPreview] = useState<{ amountUsdt: number; network: string; address: string; remaining: number } | null>(
    null,
  );
  const owner = session?.role === "owner";

  useEffect(() => {
    if (!owner) return;
    let cancelled = false;
    fetch("/api/wallet", { cache: "no-store" })
      .then((res) => res.json() as Promise<{ wallet?: Wallet; error?: string }>)
      .then((json) => {
        if (cancelled) return;
        if (!json.wallet) throw new Error(json.error || "Could not load wallet");
        setWallet(json.wallet);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load wallet");
      });
    return () => {
      cancelled = true;
    };
  }, [owner]);

  async function previewWithdraw() {
    setError(null);
    setPreview(null);
    const res = await fetch("/api/wallet/withdraw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountUsdt: Number(amount), network, address, confirm: false }),
    });
    const json = (await res.json()) as { preview?: typeof preview; error?: string };
    if (!res.ok || !json.preview) throw new Error(json.error || "Could not validate withdrawal");
    setPreview(json.preview);
  }

  async function confirmWithdraw() {
    setError(null);
    const res = await fetch("/api/wallet/withdraw", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountUsdt: Number(amount), network, address, confirm: true }),
    });
    const json = (await res.json()) as { wallet?: Wallet; error?: string };
    if (!res.ok || !json.wallet) throw new Error(json.error || "Withdrawal failed");
    setWallet(json.wallet);
    setPreview(null);
    setAmount("");
    setAddress("");
  }

  if (!owner) {
    return <div className="error-banner">Only the owner can open the USDT wallet.</div>;
  }

  return (
    <section className="phase3-panel">
      <div className="section-head">
        <div>
          <h2>Owner wallet</h2>
          <p>Subscription payments arrive here in USDT. Withdrawals are validated, confirmed, and recorded permanently.</p>
        </div>
      </div>
      {error ? <div className="error-banner">{error}</div> : null}
      <div className="member-status">
        <div className="stat">
          <span>Balance</span>
          <strong className="num">{wallet ? `${wallet.balance.toFixed(2)} USDT` : "—"}</strong>
        </div>
      </div>
      <div className="wallet-form">
        <label>
          Amount (USDT)
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label>
          Network
          <select value={network} onChange={(e) => setNetwork(e.target.value)}>
            <option value="TRC20">TRC20</option>
            <option value="BEP20">BEP20</option>
            <option value="ERC20">ERC20</option>
          </select>
        </label>
        <label>
          Destination address
          <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder={network === "TRC20" ? "T..." : "0x..."} />
        </label>
        <button className="btn" type="button" onClick={() => previewWithdraw().catch((err) => setError(err.message))}>
          Validate address
        </button>
      </div>
      {preview ? (
        <div className="payment-scaffold">
          <strong>Confirm withdrawal</strong>
          <p>
            Send {preview.amountUsdt} USDT on {preview.network} to {preview.address}. Remaining balance: {preview.remaining}{" "}
            USDT.
          </p>
          <button className="btn primary" type="button" onClick={() => confirmWithdraw().catch((err) => setError(err.message))}>
            Confirm and withdraw
          </button>
        </div>
      ) : null}
      <h3>Transaction history</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Type</th>
              <th>Amount</th>
              <th>Balance</th>
              <th>Note</th>
            </tr>
          </thead>
          <tbody>
            {(wallet?.ledger || []).map((row) => (
              <tr key={row.id}>
                <td>{row.createdAt ? formatKsaDateTime(row.createdAt) : "—"}</td>
                <td>{row.kind}</td>
                <td className="num">{row.amountUsdt}</td>
                <td className="num">{row.balanceAfter}</td>
                <td>{row.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>Withdrawals</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Amount</th>
              <th>Network</th>
              <th>Address</th>
              <th>Status</th>
              <th>Tx</th>
            </tr>
          </thead>
          <tbody>
            {(wallet?.withdrawals || []).map((row) => (
              <tr key={row.id}>
                <td>{row.createdAt ? formatKsaDateTime(row.createdAt) : "—"}</td>
                <td className="num">{row.amountUsdt}</td>
                <td>{row.network}</td>
                <td>{row.address}</td>
                <td>{row.status}</td>
                <td>{row.txId || "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
