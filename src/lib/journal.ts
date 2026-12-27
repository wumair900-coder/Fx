import { randomBytes } from "node:crypto";
import { sql } from "./db";
import type { Direction } from "./types";

export type JournalEntry = {
  id: string;
  userId: string;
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

type JournalRow = {
  id: string;
  user_id: string;
  pair: string;
  side: string;
  entry_price: number | null;
  exit_price: number | null;
  tags: string[] | string | null;
  lessons: string | null;
  notes: string | null;
  created_at: string | Date;
  updated_at: string | Date;
};

function parseTags(value: string[] | string | null) {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
    }
  }
  return [];
}

function rowToEntry(row: JournalRow): JournalEntry {
  return {
    id: row.id,
    userId: row.user_id,
    pair: row.pair,
    side: row.side === "SHORT" ? "SHORT" : "LONG",
    entryPrice: row.entry_price == null ? null : Number(row.entry_price),
    exitPrice: row.exit_price == null ? null : Number(row.exit_price),
    tags: parseTags(row.tags),
    lessons: row.lessons ?? "",
    notes: row.notes ?? "",
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export type JournalInput = {
  pair: string;
  side: string;
  entryPrice?: number | string | null;
  exitPrice?: number | string | null;
  tags?: string[] | string | null;
  lessons?: string | null;
  notes?: string | null;
};

function normalizePair(pair: string) {
  const value = pair.trim().toUpperCase().replace("/", "_");
  if (!/^[A-Z0-9]{2,20}(_[A-Z0-9]{2,10})?$/.test(value)) {
    throw new Error("Enter a valid pair such as BTC_USDT");
  }
  return value.includes("_") ? value : `${value}_USDT`;
}

function optionalPrice(value: number | string | null | undefined, label: string) {
  if (value == null || value === "") return null;
  const price = Number(value);
  if (!Number.isFinite(price) || price <= 0) throw new Error(`${label} must be greater than 0`);
  return price;
}

function normalizeInput(input: JournalInput) {
  const side = String(input.side || "").toUpperCase();
  if (side !== "LONG" && side !== "SHORT") throw new Error("Side must be LONG or SHORT");
  const tags = Array.isArray(input.tags)
    ? input.tags.map((tag) => String(tag).trim()).filter(Boolean)
    : String(input.tags || "")
        .split(",")
        .map((tag) => tag.trim())
        .filter(Boolean);
  return {
    pair: normalizePair(input.pair || ""),
    side: side as Direction,
    entryPrice: optionalPrice(input.entryPrice, "Entry price"),
    exitPrice: optionalPrice(input.exitPrice, "Exit price"),
    tags,
    lessons: String(input.lessons || "").trim(),
    notes: String(input.notes || "").trim(),
  };
}

export async function listJournal(userId: string) {
  const rows = await sql<JournalRow>(
    `select * from trade_journal where user_id = $1 order by created_at desc`,
    [userId],
  );
  return rows.map(rowToEntry);
}

export async function createJournalEntry(userId: string, input: JournalInput) {
  const data = normalizeInput(input);
  const id = `journal_${randomBytes(8).toString("hex")}`;
  const createdAt = new Date().toISOString();
  await sql(
    `insert into trade_journal (
      id, user_id, pair, side, entry_price, exit_price, tags, lessons, notes, created_at, updated_at
    ) values ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$10)`,
    [id, userId, data.pair, data.side, data.entryPrice, data.exitPrice, JSON.stringify(data.tags), data.lessons, data.notes, createdAt],
  );
  const rows = await sql<JournalRow>(`select * from trade_journal where id = $1 and user_id = $2 limit 1`, [id, userId]);
  if (!rows[0]) throw new Error("Journal entry was not saved");
  return rowToEntry(rows[0]);
}

export async function updateJournalEntry(userId: string, id: string, input: JournalInput) {
  const existing = await sql<JournalRow>(`select * from trade_journal where id = $1 and user_id = $2 limit 1`, [id, userId]);
  if (!existing[0]) throw new Error("Journal entry not found");
  const data = normalizeInput(input);
  await sql(
    `update trade_journal
     set pair = $3, side = $4, entry_price = $5, exit_price = $6, tags = $7::jsonb,
         lessons = $8, notes = $9, updated_at = now()
     where id = $1 and user_id = $2`,
    [id, userId, data.pair, data.side, data.entryPrice, data.exitPrice, JSON.stringify(data.tags), data.lessons, data.notes],
  );
  const rows = await sql<JournalRow>(`select * from trade_journal where id = $1 and user_id = $2 limit 1`, [id, userId]);
  if (!rows[0]) throw new Error("Journal entry not found");
  if (new Date(rows[0].created_at).toISOString() !== new Date(existing[0].created_at).toISOString()) {
    throw new Error("Journal created_at must stay immutable");
  }
  return rowToEntry(rows[0]);
}

export async function deleteJournalEntry(userId: string, id: string) {
  const existing = await sql<{ id: string }>(`select id from trade_journal where id = $1 and user_id = $2 limit 1`, [id, userId]);
  if (!existing[0]) throw new Error("Journal entry not found");
  await sql(`delete from trade_journal where id = $1 and user_id = $2`, [id, userId]);
  return { ok: true, id };
}
