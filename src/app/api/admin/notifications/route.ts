import { requireAdmin } from "@/lib/access";
import { getNotificationSettings, updateNotificationSettings } from "@/lib/admin";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const settings = await getNotificationSettings();
    return Response.json({ settings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load notification settings";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const body = (await request.json()) as Partial<Record<"signals" | "chat" | "stories" | "announcements", boolean>>;
    const settings = await updateNotificationSettings(body);
    return Response.json({ ok: true, settings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save notification settings";
    return Response.json({ error: message }, { status: 400 });
  }
}
