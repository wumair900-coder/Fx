import { userFromRequest, type AuthUser } from "./auth";
import { expireSubscriptions } from "./subscriptions";
import { hasTier, isAdminRole } from "./access";

export function canReceiveSignals(user: AuthUser | null) {
  if (!user) return false;
  if (isAdminRole(user.role)) return true;
  return hasTier(user, "premium");
}

export async function requireSignalAccess(request: Request) {
  await expireSubscriptions();
  const user = await userFromRequest(request);
  if (canReceiveSignals(user)) return { user, response: null };
  return {
    user,
    response: Response.json(
      {
        error: user
          ? "An active subscription is required to receive signals"
          : "Sign in and subscribe to receive signals",
        paywall: true,
        signals: [],
      },
      { status: 402 },
    ),
  };
}
