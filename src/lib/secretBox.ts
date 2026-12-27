import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { sql } from "./db";

async function boxSecret() {
  const fromEnv = process.env.SESSION_SECRET?.trim() || process.env.TELEGRAM_SECRET?.trim();
  if (fromEnv) return fromEnv;
  const rows = await sql<{ value: string }>(`select value from app_settings where key = 'session_secret' limit 1`);
  if (rows[0]?.value) return rows[0].value;
  const secret = randomBytes(32).toString("hex");
  await sql(
    `insert into app_settings (key, value) values ('session_secret', $1)
     on conflict (key) do nothing`,
    [secret],
  );
  const saved = await sql<{ value: string }>(`select value from app_settings where key = 'session_secret' limit 1`);
  return saved[0]?.value || secret;
}

function keyFromSecret(secret: string) {
  return scryptSync(secret, "umair-fx-telegram", 32);
}

export async function encryptSecret(plain: string) {
  const iv = randomBytes(12);
  const key = keyFromSecret(await boxSecret());
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1$${iv.toString("hex")}$${tag.toString("hex")}$${encrypted.toString("hex")}`;
}

export async function decryptSecret(payload: string) {
  const [version, ivHex, tagHex, dataHex] = payload.split("$");
  if (version !== "v1" || !ivHex || !tagHex || !dataHex) throw new Error("Stored secret is unreadable");
  const key = keyFromSecret(await boxSecret());
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivHex, "hex"));
  decipher.setAuthTag(Buffer.from(tagHex, "hex"));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]).toString("utf8");
}
