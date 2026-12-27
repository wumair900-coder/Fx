import { sql } from "./db";
import { decryptSecret, encryptSecret } from "./secretBox";

export type TelegramPublicSettings = {
  configured: boolean;
  chatId: string | null;
  enabled: boolean;
  tokenHint: string | null;
};

const TOKEN_KEY = "telegram_bot_token_enc";
const CHAT_KEY = "telegram_chat_id";
const ENABLED_KEY = "telegram_enabled";

export function validateTelegramToken(token: string) {
  const value = token.trim();
  if (!/^\d{6,}:[A-Za-z0-9_-]{20,}$/.test(value)) {
    throw new Error("Enter a valid Telegram bot token");
  }
  return value;
}

export function validateTelegramChatId(chatId: string) {
  const value = chatId.trim();
  if (!/^(-?\d{5,}|@[A-Za-z0-9_]{5,})$/.test(value)) {
    throw new Error("Enter a valid Telegram chat ID");
  }
  return value;
}

async function readSetting(key: string) {
  const rows = await sql<{ value: string }>(`select value from app_settings where key = $1 limit 1`, [key]);
  return rows[0]?.value ?? null;
}

async function saveSetting(key: string, value: string) {
  await sql(
    `insert into app_settings (key, value, updated_at) values ($1, $2, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [key, value],
  );
}

export async function getTelegramPublicSettings(): Promise<TelegramPublicSettings> {
  const [tokenEnc, chatId, enabled] = await Promise.all([
    readSetting(TOKEN_KEY),
    readSetting(CHAT_KEY),
    readSetting(ENABLED_KEY),
  ]);
  return {
    configured: Boolean(tokenEnc),
    chatId: chatId || null,
    enabled: enabled === "1" || enabled === "true",
    tokenHint: tokenEnc ? "saved" : null,
  };
}

export async function saveTelegramSettings(input: {
  botToken?: string | null;
  chatId?: string | null;
  enabled?: boolean | null;
}) {
  if (input.botToken != null && String(input.botToken).trim() !== "") {
    const token = validateTelegramToken(String(input.botToken));
    await saveSetting(TOKEN_KEY, await encryptSecret(token));
  }
  if (input.chatId != null && String(input.chatId).trim() !== "") {
    await saveSetting(CHAT_KEY, validateTelegramChatId(String(input.chatId)));
  }
  if (input.enabled != null) {
    await saveSetting(ENABLED_KEY, input.enabled ? "1" : "0");
  }
  return getTelegramPublicSettings();
}

async function loadTelegramCredentials() {
  const [tokenEnc, chatId, enabled] = await Promise.all([
    readSetting(TOKEN_KEY),
    readSetting(CHAT_KEY),
    readSetting(ENABLED_KEY),
  ]);
  if (!tokenEnc || !chatId) return null;
  return {
    token: await decryptSecret(tokenEnc),
    chatId,
    enabled: enabled === "1" || enabled === "true",
  };
}

export async function sendTelegramMessage(text: string, opts?: { requireEnabled?: boolean }) {
  const creds = await loadTelegramCredentials();
  if (!creds) throw new Error("Telegram bot token and chat ID must be saved first");
  if (opts?.requireEnabled !== false && !creds.enabled) {
    throw new Error("Telegram alerts are disabled");
  }
  const response = await fetch(`https://api.telegram.org/bot${creds.token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: creds.chatId,
      text,
      disable_web_page_preview: true,
    }),
  });
  const json = (await response.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
  if (!response.ok || !json?.ok) {
    throw new Error(json?.description || `Telegram send failed (${response.status})`);
  }
  return { ok: true };
}

export function telegramPayloadHasSecret(payload: unknown) {
  const text = JSON.stringify(payload ?? {});
  return /\d{6,}:[A-Za-z0-9_-]{20,}/.test(text) || /telegram_bot_token/i.test(text);
}
