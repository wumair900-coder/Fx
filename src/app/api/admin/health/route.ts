import { requireAdmin } from "@/lib/access";
import { adminHealth } from "@/lib/admin";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const health = await adminHealth();
    return Response.json({ health });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not check health";
    return Response.json({ error: message }, { status: 500 });
  }
}
