import {
  MAX_STORY_CAPTION,
  MAX_STORY_IMAGE_DATA_CHARS,
  MAX_STORY_TEXT,
  STORY_GRADIENTS,
  STORY_TTL_MS,
  type SignalSnapshot,
  type StoryGradient,
  type StoryKind,
} from "./community-types";

const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/i;
const VISITOR_ID_RE = /^[A-Za-z0-9_-]{8,80}$/;

export function isStoryKind(value: unknown): value is StoryKind {
  return value === "text" || value === "image" || value === "video" || value === "signal";
}

export function isStoryExpired(expiresAt: string | Date, now = Date.now()) {
  const expires = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  return !Number.isFinite(expires) || expires <= now;
}

export function storyExpiryIso(createdAt: Date | string | number = Date.now()) {
  const created = createdAt instanceof Date ? createdAt.getTime() : new Date(createdAt).getTime();
  return new Date(created + STORY_TTL_MS).toISOString();
}

export function remainingStoryHours(expiresAt: string | Date, now = Date.now()) {
  const expires = expiresAt instanceof Date ? expiresAt.getTime() : new Date(expiresAt).getTime();
  if (!Number.isFinite(expires)) return 0;
  const ms = expires - now;
  if (ms <= 0) return 0;
  return Math.max(1, Math.ceil(ms / 3_600_000));
}

export function normalizeGradient(value: unknown): StoryGradient {
  if (typeof value === "string" && (STORY_GRADIENTS as readonly string[]).includes(value)) {
    return value as StoryGradient;
  }
  return "emerald";
}

export function sanitizeOptionalCaption(value: unknown, max = MAX_STORY_CAPTION) {
  if (value == null) return null;
  const text = String(value).replace(/\s+/g, " ").trim();
  if (!text) return null;
  if (text.length > max) throw new Error(`Caption must be ${max} characters or fewer`);
  return text;
}

export function sanitizeStoryText(value: unknown) {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!text) throw new Error("Story text is required");
  if (text.length > MAX_STORY_TEXT) throw new Error(`Story text must be ${MAX_STORY_TEXT} characters or fewer`);
  return text;
}

export function parseImageDataUrl(value: unknown) {
  if (typeof value !== "string" || !value.trim()) throw new Error("Choose an image to post");
  if (value.length > MAX_STORY_IMAGE_DATA_CHARS) {
    throw new Error("Image is too large. Please choose a smaller photo.");
  }
  const match = DATA_URL_RE.exec(value.trim());
  if (!match) throw new Error("Image must be a JPEG, PNG, or WEBP data URL");
  const mimeType = match[1].toLowerCase() === "image/jpg" ? "image/jpeg" : match[1].toLowerCase();
  const bytes = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
  if (!bytes.byteLength) throw new Error("Image upload is empty");
  return { mimeType, bytes: new Uint8Array(bytes) };
}

function finiteNumber(value: unknown, label: string) {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) throw new Error(`${label} is required`);
  return n;
}

export function parseSignalSnapshot(value: unknown): SignalSnapshot {
  if (!value || typeof value !== "object") throw new Error("Pick a live signal or upload a signal screenshot");
  const row = value as Record<string, unknown>;
  const symbol = String(row.symbol || "").trim().toUpperCase();
  if (!symbol) throw new Error("Signal pair is required");
  const direction = String(row.direction || "").toUpperCase();
  if (direction !== "LONG" && direction !== "SHORT") throw new Error("Signal direction must be LONG or SHORT");
  const timeframe = String(row.timeframe || "").trim() || "1h";
  const timestamp = String(row.timestamp || new Date().toISOString());
  return {
    symbol,
    direction,
    timeframe,
    entry: finiteNumber(row.entry, "Entry"),
    tp1: finiteNumber(row.tp1, "TP1"),
    tp2: finiteNumber(row.tp2, "TP2"),
    tp3: finiteNumber(row.tp3, "TP3"),
    sl: finiteNumber(row.sl, "SL"),
    leverage: finiteNumber(row.leverage ?? 20, "Leverage"),
    timestamp,
    priceScale: Number.isFinite(Number(row.priceScale)) ? Number(row.priceScale) : 4,
  };
}

export function viewerKeyFor(userId: string | null | undefined, visitorId: unknown) {
  if (userId) return `user:${userId}`;
  if (typeof visitorId !== "string" || !VISITOR_ID_RE.test(visitorId.trim())) {
    throw new Error("A visitor id is required to record this view");
  }
  return `anon:${visitorId.trim()}`;
}

export function isValidVisitorId(value: unknown): value is string {
  return typeof value === "string" && VISITOR_ID_RE.test(value.trim());
}
