import { requireAdmin } from "@/lib/access";
import { adminAnalytics, adminHealth } from "@/lib/admin";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const [analytics, health] = await Promise.all([adminAnalytics(), adminHealth()]);
    return Response.json({ analytics, health });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load admin overview";
    return Response.json({ error: message }, { status: 500 });
  }
}
