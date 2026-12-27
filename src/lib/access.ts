import { userFromRequest, type AuthUser } from "./auth";
import { TIER_RANK, type SubscriptionTier, type UserRole } from "./community-types";

export function isAdminRole(role: string | null | undefined) {
  return role === "owner" || role === "admin";
}

export function normalizeTier(value: string | null | undefined): SubscriptionTier {
  if (value === "premium" || value === "vip") return value;
  return "free";
}

export function effectiveTier(user: Pick<AuthUser, "role" | "subscriptionTier" | "subscriptionExpiresAt"> | null): SubscriptionTier {
  if (!user) return "free";
  if (isAdminRole(user.role)) return "vip";
  const tier = normalizeTier(user.subscriptionTier);
  if (tier === "free") return "free";
  if (!user.subscriptionExpiresAt) return tier;
  if (new Date(user.subscriptionExpiresAt).getTime() <= Date.now()) return "free";
  return tier;
}

export function hasTier(
  user: Pick<AuthUser, "role" | "subscriptionTier" | "subscriptionExpiresAt"> | null,
  needed: SubscriptionTier,
) {
  return TIER_RANK[effectiveTier(user)] >= TIER_RANK[needed];
}

export function canPostMediaStories(user: AuthUser | null) {
  return Boolean(user && (isAdminRole(user.role) || hasTier(user, "premium")));
}

export async function requireUser(request: Request) {
  const user = await userFromRequest(request);
  if (!user) return { user: null, response: Response.json({ error: "Sign in required" }, { status: 401 }) };
  if (user.banned) return { user, response: Response.json({ error: "This account is banned" }, { status: 403 }) };
  return { user, response: null };
}

export async function requireAdmin(request: Request) {
  const gate = await requireUser(request);
  if (gate.response) return gate;
  if (!isAdminRole(gate.user?.role)) {
    return { user: gate.user, response: Response.json({ error: "Admin access required" }, { status: 403 }) };
  }
  return gate;
}

export async function requireTier(request: Request, needed: SubscriptionTier) {
  const gate = await requireUser(request);
  if (gate.response) return gate;
  if (!hasTier(gate.user, needed)) {
    return {
      user: gate.user,
      response: Response.json(
        { error: `${needed === "vip" ? "VIP" : "Premium"} membership required`, requiredTier: needed },
        { status: 403 },
      ),
    };
  }
  return gate;
}

export function asRole(value: string | null | undefined): UserRole {
  if (value === "owner" || value === "admin") return value;
  return "viewer";
}
