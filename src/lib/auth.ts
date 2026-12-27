import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { sql } from "./db";

export const SESSION_COOKIE = "umair_fx_session";
const SESSION_DAYS = 30;

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: "owner" | "admin" | "viewer";
  subscriptionTier: "free" | "premium" | "vip";
  subscriptionExpiresAt: string | null;
  banned: boolean;
  mutedUntil: string | null;
};

type UserRow = {
  id: string;
  email: string;
  name: string;
  password_hash: string;
  role: string;
  subscription_tier?: string | null;
  subscription_expires_at?: string | Date | null;
  banned?: boolean | string | null;
  muted_until?: string | Date | null;
};

const USER_COLUMNS = `id, email, name, password_hash, role, subscription_tier, subscription_expires_at, banned, muted_until`;

function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password: string, stored: string) {
  const [scheme, salt, hash] = stored.split("$");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const next = scryptSync(password, salt, 64);
  const prev = Buffer.from(hash, "hex");
  return prev.length === next.length && timingSafeEqual(prev, next);
}

async function sessionSecret() {
  const fromEnv = process.env.SESSION_SECRET?.trim();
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

function hashToken(token: string) {
  return createHmac("sha256", "umair-fx-session").update(token).digest("hex");
}

export function signSessionValue(sessionId: string, token: string, secret: string) {
  const payload = `${sessionId}.${token}`;
  const sig = createHmac("sha256", secret).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

export function readSessionValue(value: string | undefined, secret: string) {
  if (!value) return null;
  const parts = value.split(".");
  if (parts.length !== 3) return null;
  const [sessionId, token, sig] = parts;
  const expected = createHmac("sha256", secret).update(`${sessionId}.${token}`).digest("hex");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return { sessionId, token };
}

export function sessionCookie(value: string, maxAge = SESSION_DAYS * 24 * 60 * 60) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

export function clearSessionCookie() {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function cookieFromRequest(request: Request) {
  const header = request.headers.get("cookie") || "";
  const match = header.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${SESSION_COOKIE}=`));
  return match ? decodeURIComponent(match.slice(SESSION_COOKIE.length + 1)) : undefined;
}

function isoOrNull(value: string | Date | null | undefined) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function publicUser(row: UserRow): AuthUser {
  const role = row.role === "owner" || row.role === "admin" ? row.role : "viewer";
  const tier = row.subscription_tier === "premium" || row.subscription_tier === "vip" ? row.subscription_tier : "free";
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role,
    subscriptionTier: tier,
    subscriptionExpiresAt: isoOrNull(row.subscription_expires_at),
    banned: row.banned === true || row.banned === "t" || row.banned === "true",
    mutedUntil: isoOrNull(row.muted_until),
  };
}

export async function linkUnownedSignals(ownerId: string) {
  await sql(`update signals set owner_user_id = $1 where owner_user_id is null`, [ownerId]);
  await sql(`update signal_history set owner_user_id = $1 where owner_user_id is null`, [ownerId]);
}

async function ownerExists() {
  const rows = await sql<{ id: string }>(`select id from users where role = 'owner' limit 1`);
  return rows[0]?.id ?? null;
}

function shouldBeOwner(email: string, existingOwnerId: string | null) {
  const configured = process.env.OWNER_EMAIL?.trim().toLowerCase();
  if (configured) return email === configured;
  return !existingOwnerId;
}

export async function createUser(input: { email: string; password: string; name: string }) {
  const email = normalizeEmail(input.email);
  const name = input.name.trim();
  const password = input.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Enter a valid email address");
  if (name.length < 2) throw new Error("Enter your name");
  if (password.length < 8) throw new Error("Password must be at least 8 characters");
  const existing = await sql<{ id: string }>(`select id from users where email = $1 limit 1`, [email]);
  if (existing.length) throw new Error("An account with this email already exists");

  const ownerId = await ownerExists();
  const role = shouldBeOwner(email, ownerId) ? "owner" : "viewer";
  const id = `user_${randomBytes(8).toString("hex")}`;
  await sql(
    `insert into users (id, email, name, password_hash, role) values ($1,$2,$3,$4,$5)`,
    [id, email, name, hashPassword(password), role],
  );
  if (role === "owner") await linkUnownedSignals(id);
  return publicUser({
    id,
    email,
    name,
    password_hash: "",
    role,
    subscription_tier: "free",
    subscription_expires_at: null,
    banned: false,
    muted_until: null,
  });
}

export async function authenticateUser(emailInput: string, password: string) {
  const email = normalizeEmail(emailInput);
  const rows = await sql<UserRow>(`select ${USER_COLUMNS} from users where email = $1 limit 1`, [email]);
  const row = rows[0];
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new Error("Email or password is incorrect");
  }
  if (row.banned === true || row.banned === "t" || row.banned === "true") {
    throw new Error("This account is banned");
  }
  if (row.role === "owner") await linkUnownedSignals(row.id);
  return publicUser(row);
}

export async function createSession(userId: string) {
  const sessionId = randomBytes(12).toString("hex");
  const token = randomBytes(24).toString("hex");
  const expires = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  await sql(
    `insert into user_sessions (id, user_id, token_hash, expires_at) values ($1,$2,$3,$4)`,
    [sessionId, userId, hashToken(token), expires],
  );
  const secret = await sessionSecret();
  return signSessionValue(sessionId, token, secret);
}

export async function destroySession(cookieValue: string | undefined) {
  const secret = await sessionSecret();
  const parsed = readSessionValue(cookieValue, secret);
  if (!parsed) return;
  await sql(`delete from user_sessions where id = $1`, [parsed.sessionId]);
}

export async function userFromRequest(request: Request) {
  const secret = await sessionSecret();
  const parsed = readSessionValue(cookieFromRequest(request), secret);
  if (!parsed) return null;
  const rows = await sql<UserRow & { expires_at: string | Date; token_hash: string }>(
    `select u.id, u.email, u.name, u.password_hash, u.role, u.subscription_tier, u.subscription_expires_at,
            u.banned, u.muted_until, s.expires_at, s.token_hash
     from user_sessions s
     join users u on u.id = s.user_id
     where s.id = $1
     limit 1`,
    [parsed.sessionId],
  );
  const row = rows[0];
  if (!row) return null;
  if (new Date(row.expires_at).getTime() <= Date.now()) {
    await sql(`delete from user_sessions where id = $1`, [parsed.sessionId]);
    return null;
  }
  const expected = hashToken(parsed.token);
  const a = Buffer.from(row.token_hash);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const user = publicUser(row);
  if (user.banned) return null;
  return user;
}

export async function requireAdmin(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return { user: null, response: Response.json({ error: "Sign in required" }, { status: 401 }) };
  if (user.role !== "owner" && user.role !== "admin") {
    return { user, response: Response.json({ error: "Admin access required" }, { status: 403 }) };
  }
  return { user, response: null };
}

export async function requireOwner(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return { user: null, response: Response.json({ error: "Sign in required" }, { status: 401 }) };
  if (user.role !== "owner") return { user, response: Response.json({ error: "Only the owner can do that" }, { status: 403 }) };
  return { user, response: null };
}

export async function currentOwnerId() {
  return ownerExists();
}
