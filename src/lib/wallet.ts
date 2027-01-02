import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { nowPaymentsCurrency, validateWithdrawAddress, type WithdrawNetwork } from "./cryptoAddress";
import { createProviderPayout, paymentMode } from "./payments";

const WITHDRAW_WINDOW_MS = 15 * 60 * 1000;
const WITHDRAW_MAX_ATTEMPTS = 5;

export type LedgerRow = {
  id: string;
  kind: string;
  amount_usdt: number;
  balance_after: number;
  ref_type: string | null;
  ref_id: string | null;
  note: string | null;
  created_at: string | Date;
};

export type WithdrawalRow = {
  id: string;
  amount_usdt: number;
  network: string;
  address: string;
  status: string;
  tx_id: string | null;
  provider_payout_id: string | null;
  error: string | null;
  requested_by: string;
  confirmed_at: string | Date | null;
  created_at: string | Date;
  updated_at: string | Date;
};

function iso(value: string | Date | null | undefined) {
  if (!value) return null;
  return new Date(value).toISOString();
}

export async function walletBalance() {
  const rows = await sql<{ balance: number | null }>(
    `select balance_after as balance from wallet_ledger order by created_at desc, id desc limit 1`,
  );
  return Number(rows[0]?.balance ?? 0);
}

export async function creditWallet(input: { amountUsdt: number; refType: string; refId: string; note: string }) {
  const existing = await sql<{ id: string }>(
    `select id from wallet_ledger where ref_type = $1 and ref_id = $2 limit 1`,
    [input.refType, input.refId],
  );
  if (existing[0]) return { credited: false, balance: await walletBalance() };
  const balance = await walletBalance();
  const next = Number((balance + input.amountUsdt).toFixed(8));
  await sql(
    `insert into wallet_ledger (id, kind, amount_usdt, balance_after, ref_type, ref_id, note)
     values ($1,'credit',$2,$3,$4,$5,$6)`,
    [`led_${randomBytes(8).toString("hex")}`, input.amountUsdt, next, input.refType, input.refId, input.note],
  );
  return { credited: true, balance: next };
}

async function debitWallet(input: { amountUsdt: number; refType: string; refId: string; note: string }) {
  const existing = await sql<{ id: string }>(
    `select id from wallet_ledger where ref_type = $1 and ref_id = $2 limit 1`,
    [input.refType, input.refId],
  );
  if (existing[0]) return { debited: false, balance: await walletBalance() };
  const balance = await walletBalance();
  if (input.amountUsdt > balance + 1e-9) throw new Error("Withdrawal exceeds the wallet balance");
  const next = Number((balance - input.amountUsdt).toFixed(8));
  await sql(
    `insert into wallet_ledger (id, kind, amount_usdt, balance_after, ref_type, ref_id, note)
     values ($1,'debit',$2,$3,$4,$5,$6)`,
    [`led_${randomBytes(8).toString("hex")}`, -Math.abs(input.amountUsdt), next, input.refType, input.refId, input.note],
  );
  return { debited: true, balance: next };
}

export async function listWalletHistory() {
  const [ledger, withdrawals] = await Promise.all([
    sql<LedgerRow>(`select * from wallet_ledger order by created_at desc`),
    sql<WithdrawalRow>(`select * from withdrawals order by created_at desc`),
  ]);
  return {
    balance: await walletBalance(),
    currency: "USDT",
    ledger: ledger.map((row) => ({
      id: row.id,
      kind: row.kind,
      amountUsdt: Number(row.amount_usdt),
      balanceAfter: Number(row.balance_after),
      refType: row.ref_type,
      refId: row.ref_id,
      note: row.note,
      createdAt: iso(row.created_at),
    })),
    withdrawals: withdrawals.map((row) => ({
      id: row.id,
      amountUsdt: Number(row.amount_usdt),
      network: row.network,
      address: row.address,
      status: row.status,
      txId: row.tx_id,
      payoutId: row.provider_payout_id,
      error: row.error,
      requestedBy: row.requested_by,
      confirmedAt: iso(row.confirmed_at),
      createdAt: iso(row.created_at),
      updatedAt: iso(row.updated_at),
    })),
  };
}

async function assertWithdrawRateLimit(actorId: string) {
  const since = new Date(Date.now() - WITHDRAW_WINDOW_MS).toISOString();
  const rows = await sql<{ n: number }>(
    `select count(*)::int as n from withdrawal_attempts where actor_id = $1 and created_at >= $2`,
    [actorId, since],
  );
  if (Number(rows[0]?.n ?? 0) >= WITHDRAW_MAX_ATTEMPTS) {
    throw new Error("Too many withdrawal attempts. Wait 15 minutes and try again.");
  }
  await sql(`insert into withdrawal_attempts (id, actor_id) values ($1,$2)`, [
    `wa_${randomBytes(8).toString("hex")}`,
    actorId,
  ]);
}

export async function previewWithdrawal(input: { amountUsdt: number; network: string; address: string }) {
  const amount = Number(input.amountUsdt);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter a withdrawal amount greater than 0");
  const checked = validateWithdrawAddress(input.network, input.address);
  if (!checked.ok) throw new Error(checked.error);
  const balance = await walletBalance();
  if (amount > balance + 1e-9) throw new Error("Withdrawal exceeds the wallet balance");
  return {
    amountUsdt: Number(amount.toFixed(8)),
    network: checked.network,
    address: checked.address,
    balance,
    remaining: Number((balance - amount).toFixed(8)),
    paymentsConfigured: paymentMode() !== "unconfigured",
  };
}

export async function executeWithdrawal(input: {
  actorId: string;
  amountUsdt: number;
  network: string;
  address: string;
  confirm: boolean;
}) {
  await assertWithdrawRateLimit(input.actorId);
  if (!input.confirm) throw new Error("Confirm the withdrawal before sending");
  const preview = await previewWithdrawal(input);
  const id = `wd_${randomBytes(8).toString("hex")}`;
  await sql(
    `insert into withdrawals (id, amount_usdt, network, address, status, requested_by, confirmed_at)
     values ($1,$2,$3,$4,'pending',$5, now())`,
    [id, preview.amountUsdt, preview.network, preview.address, input.actorId],
  );
  await debitWallet({
    amountUsdt: preview.amountUsdt,
    refType: "withdrawal",
    refId: id,
    note: `Withdraw ${preview.amountUsdt} USDT on ${preview.network}`,
  });

  const payout = await createProviderPayout({
    withdrawalId: id,
    address: preview.address,
    amount: preview.amountUsdt,
    currency: nowPaymentsCurrency(preview.network as WithdrawNetwork),
  });

  if (!payout.ok) {
    await creditWallet({
      amountUsdt: preview.amountUsdt,
      refType: "withdrawal_refund",
      refId: id,
      note: `Refund failed withdrawal ${id}`,
    });
    await sql(
      `update withdrawals set status = 'failed', error = $2, updated_at = now() where id = $1`,
      [id, payout.error],
    );
    throw new Error(payout.error);
  }

  await sql(
    `update withdrawals
     set status = $2, tx_id = $3, provider_payout_id = $4, updated_at = now()
     where id = $1`,
    [id, payout.txId ? "completed" : "submitted", payout.txId, payout.payoutId],
  );
  return listWalletHistory();
}
