import { DEFAULT_FEE_PCT, DEFAULT_LEVERAGE, resolveFeePct } from "../config/trading";
import { sql } from "./db";

export type AppSettings = {
  defaultLeverage: number;
  defaultFeePct: number;
};

export async function getAppSettings(): Promise<AppSettings> {
  const rows = await sql<{ key: string; value: string }>(
    `select key, value from app_settings where key in ('default_leverage', 'default_fee_pct')`,
  );
  const map = new Map(rows.map((row) => [row.key, row.value]));
  const leverage = Number(map.get("default_leverage"));
  const fee = map.has("default_fee_pct") ? Number(map.get("default_fee_pct")) : DEFAULT_FEE_PCT;
  return {
    defaultLeverage: Number.isFinite(leverage) && leverage > 0 ? leverage : DEFAULT_LEVERAGE,
    defaultFeePct: resolveFeePct(Number.isFinite(fee) ? fee : DEFAULT_FEE_PCT),
  };
}

export async function updateAppSettings(input: { defaultLeverage?: number; defaultFeePct?: number }) {
  const current = await getAppSettings();
  const next: AppSettings = {
    defaultLeverage:
      input.defaultLeverage == null ? current.defaultLeverage : Number(input.defaultLeverage),
    defaultFeePct: input.defaultFeePct == null ? current.defaultFeePct : Number(input.defaultFeePct),
  };
  if (!Number.isFinite(next.defaultLeverage) || next.defaultLeverage <= 0) {
    throw new Error("Default leverage must be greater than 0");
  }
  if (!Number.isFinite(next.defaultFeePct) || next.defaultFeePct < 0) {
    throw new Error("Default fee must be 0 or greater");
  }
  await sql(
    `insert into app_settings (key, value, updated_at) values ('default_leverage', $1, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [String(next.defaultLeverage)],
  );
  await sql(
    `insert into app_settings (key, value, updated_at) values ('default_fee_pct', $1, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [String(next.defaultFeePct)],
  );
  return next;
}
