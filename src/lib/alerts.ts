import { randomBytes } from "node:crypto";
import { sql } from "./db";
import { sendTelegramMessage } from "./telegram";
import type { Direction } from "./types";

export const ALERT_KINDS = [
  "new_long",
  "new_short",
  "tp_hit",
  "sl_hit",
  "whale",
  "high_volume",
  "breakout",
  "funding",
] as const;

export type AlertKind = (typeof ALERT_KINDS)[number];

export type NotificationPrefs = {
  newLong: boolean;
  newShort: boolean;
  tpHit: boolean;
  slHit: boolean;
  whale: boolean;
  highVolume: boolean;
  breakout: boolean;
  funding: boolean;
  browserPush: boolean;
};

export type AppAlert = {
  id: string;
  kind: AlertKind;
  title: string;
  detail: string;
  symbol: string | null;
  createdAt: string;
};

type PrefsRow = {
  user_id: string;
  new_long: boolean;
  new_short: boolean;
  tp_hit: boolean;
  sl_hit: boolean;
  whale: boolean;
  high_volume: boolean;
  breakout: boolean;
  funding: boolean;
  browser_push: boolean;
};

const DEFAULT_PREFS: NotificationPrefs = {
  newLong: true,
  newShort: true,
  tpHit: true,
  slHit: true,
  whale: true,
  highVolume: false,
  breakout: true,
  funding: true,
  browserPush: false,
};

function prefsKey(userId?: string | null) {
  return userId?.trim() || "guest";
}

function rowToPrefs(row: PrefsRow | undefined): NotificationPrefs {
  if (!row) return { ...DEFAULT_PREFS };
  return {
    newLong: Boolean(row.new_long),
    newShort: Boolean(row.new_short),
    tpHit: Boolean(row.tp_hit),
    slHit: Boolean(row.sl_hit),
    whale: Boolean(row.whale),
    highVolume: Boolean(row.high_volume),
    breakout: Boolean(row.breakout),
    funding: Boolean(row.funding),
    browserPush: Boolean(row.browser_push),
  };
}

export function kindEnabled(prefs: NotificationPrefs, kind: AlertKind) {
  if (kind === "new_long") return prefs.newLong;
  if (kind === "new_short") return prefs.newShort;
  if (kind === "tp_hit") return prefs.tpHit;
  if (kind === "sl_hit") return prefs.slHit;
  if (kind === "whale") return prefs.whale;
  if (kind === "high_volume") return prefs.highVolume;
  if (kind === "breakout") return prefs.breakout;
  return prefs.funding;
}

export async function getNotificationPrefs(userId?: string | null) {
  const rows = await sql<PrefsRow>(`select * from notification_prefs where user_id = $1 limit 1`, [prefsKey(userId)]);
  return rowToPrefs(rows[0]);
}

export async function saveNotificationPrefs(userId: string | null | undefined, input: Partial<NotificationPrefs>) {
  const current = await getNotificationPrefs(userId);
  const next: NotificationPrefs = {
    newLong: input.newLong ?? current.newLong,
    newShort: input.newShort ?? current.newShort,
    tpHit: input.tpHit ?? current.tpHit,
    slHit: input.slHit ?? current.slHit,
    whale: input.whale ?? current.whale,
    highVolume: input.highVolume ?? current.highVolume,
    breakout: input.breakout ?? current.breakout,
    funding: input.funding ?? current.funding,
    browserPush: input.browserPush ?? current.browserPush,
  };
  await sql(
    `insert into notification_prefs (
      user_id, new_long, new_short, tp_hit, sl_hit, whale, high_volume, breakout, funding, browser_push, updated_at
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
    on conflict (user_id) do update set
      new_long = excluded.new_long,
      new_short = excluded.new_short,
      tp_hit = excluded.tp_hit,
      sl_hit = excluded.sl_hit,
      whale = excluded.whale,
      high_volume = excluded.high_volume,
      breakout = excluded.breakout,
      funding = excluded.funding,
      browser_push = excluded.browser_push,
      updated_at = now()`,
    [
      prefsKey(userId),
      next.newLong,
      next.newShort,
      next.tpHit,
      next.slHit,
      next.whale,
      next.highVolume,
      next.breakout,
      next.funding,
      next.browserPush,
    ],
  );
  return next;
}

export async function listAlerts(limit = 80) {
  const rows = await sql<{
    id: string;
    kind: string;
    title: string;
    detail: string;
    symbol: string | null;
    created_at: string | Date;
  }>(`select id, kind, title, detail, symbol, created_at from app_alerts order by created_at desc limit $1`, [limit]);
  return rows.map(
    (row): AppAlert => ({
      id: row.id,
      kind: (ALERT_KINDS as readonly string[]).includes(row.kind) ? (row.kind as AlertKind) : "breakout",
      title: row.title,
      detail: row.detail,
      symbol: row.symbol,
      createdAt: new Date(row.created_at).toISOString(),
    }),
  );
}

async function anyPrefEnabled(kind: AlertKind) {
  const rows = await sql<PrefsRow>(`select * from notification_prefs`);
  if (!rows.length) return kindEnabled(DEFAULT_PREFS, kind);
  return rows.some((row) => kindEnabled(rowToPrefs(row), kind));
}

export async function dispatchAlert(input: {
  id?: string;
  kind: AlertKind;
  title: string;
  detail: string;
  symbol?: string | null;
}) {
  if (!(await anyPrefEnabled(input.kind))) return null;
  const createdAt = new Date().toISOString();
  const id = input.id ?? `alert_${randomBytes(8).toString("hex")}`;
  await sql(
    `insert into app_alerts (id, kind, title, detail, symbol, payload, created_at)
     values ($1,$2,$3,$4,$5,$6::jsonb,$7)
     on conflict (id) do nothing`,
    [id, input.kind, input.title, input.detail, input.symbol ?? null, JSON.stringify({ kind: input.kind }), createdAt],
  );
  const saved = await sql<{ id: string }>(`select id from app_alerts where id = $1 limit 1`, [id]);
  if (!saved[0]) return null;
  try {
    await sendTelegramMessage(`UMAIR_FX · ${input.title}\n${input.detail}`, { requireEnabled: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!/disabled|must be saved/i.test(message)) {
      console.error("Telegram alert failed", error);
    }
  }
  return {
    id,
    kind: input.kind,
    title: input.title,
    detail: input.detail,
    symbol: input.symbol ?? null,
    createdAt,
  } satisfies AppAlert;
}

export async function alertNewSignal(signal: { id: string; symbol: string; direction: Direction; timeframe: string; entry: number }) {
  const kind: AlertKind = signal.direction === "LONG" ? "new_long" : "new_short";
  return dispatchAlert({
    id: `signal:${signal.id}:${kind}`,
    kind,
    title: `New ${signal.direction} · ${signal.symbol}`,
    detail: `${signal.timeframe} setup at ${signal.entry}. Paper signal only; not financial advice.`,
    symbol: signal.symbol,
  });
}

export async function alertHit(input: {
  signalId: string;
  symbol: string;
  eventType: string;
  hitPrice: number;
}) {
  const tp = input.eventType.startsWith("TP");
  return dispatchAlert({
    id: `hit:${input.signalId}:${input.eventType}`,
    kind: tp ? "tp_hit" : "sl_hit",
    title: `${tp ? "TP" : "SL"} hit · ${input.symbol}`,
    detail: `${input.eventType.replace("_", " ")} at ${input.hitPrice}. Counted from recorded market candles.`,
    symbol: input.symbol,
  });
}

export async function ingestMarketAlerts(input: {
  whales?: Array<{ id: string; symbol: string; title: string; detail: string }>;
  highVolume?: Array<{ symbol: string; amount24: number }>;
  breakouts?: Array<{ symbol: string; change24h: number; lastPrice: number }>;
  funding?: Array<{ symbol: string; fundingRate: number }>;
}) {
  const created: AppAlert[] = [];
  for (const whale of input.whales ?? []) {
    const alert = await dispatchAlert({
      id: `whale:${whale.id}`,
      kind: "whale",
      title: whale.title,
      detail: whale.detail,
      symbol: whale.symbol,
    });
    if (alert) created.push(alert);
  }
  for (const row of input.highVolume ?? []) {
    const alert = await dispatchAlert({
      id: `volume:${row.symbol}:${new Date().toISOString().slice(0, 13)}`,
      kind: "high_volume",
      title: `High-volume coin · ${row.symbol}`,
      detail: `24h amount ${Math.round(row.amount24).toLocaleString("en-US")} USDT from MEXC.`,
      symbol: row.symbol,
    });
    if (alert) created.push(alert);
  }
  for (const row of input.breakouts ?? []) {
    const alert = await dispatchAlert({
      id: `breakout:${row.symbol}:${new Date().toISOString().slice(0, 13)}`,
      kind: "breakout",
      title: `Breakout · ${row.symbol}`,
      detail: `24h change ${(row.change24h * 100).toFixed(2)}% at ${row.lastPrice} from MEXC.`,
      symbol: row.symbol,
    });
    if (alert) created.push(alert);
  }
  for (const row of input.funding ?? []) {
    if (Math.abs(row.fundingRate) < 0.0005) continue;
    const alert = await dispatchAlert({
      id: `funding:${row.symbol}:${new Date().toISOString().slice(0, 13)}`,
      kind: "funding",
      title: `Funding alert · ${row.symbol}`,
      detail: `Funding rate ${(row.fundingRate * 100).toFixed(4)}% from MEXC.`,
      symbol: row.symbol,
    });
    if (alert) created.push(alert);
  }
  return created;
}
