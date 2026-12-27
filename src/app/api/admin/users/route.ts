import { requireAdmin } from "@/lib/access";
import { listAdminUsers, updateAdminUser } from "@/lib/admin";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const users = await listAdminUsers();
    return Response.json({ users });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load users";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as {
      userId?: string;
      role?: string;
      banned?: boolean;
      banReason?: string;
      muteMinutes?: number | null;
      tier?: string;
      days?: number;
    };
    if (!body.userId) return Response.json({ error: "userId is required" }, { status: 400 });
    const user = await updateAdminUser(gate.user, body.userId, body);
    return Response.json({ ok: true, user });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update user";
    return Response.json({ error: message }, { status: 400 });
  }
}
