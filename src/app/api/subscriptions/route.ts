import { userFromRequest } from "@/lib/auth";
import { expireSubscriptions, getMembership } from "@/lib/subscriptions";

export async function GET(request: Request) {
  try {
    await expireSubscriptions();
    const user = await userFromRequest(request);
    const membership = await getMembership(user);
    return Response.json({ membership });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load membership";
    return Response.json({ error: message }, { status: 500 });
  }
}
