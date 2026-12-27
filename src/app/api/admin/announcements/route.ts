import { requireAdmin } from "@/lib/access";
import { listAllAnnouncements, publishAnnouncement, setAnnouncementActive } from "@/lib/announcements";

export async function GET(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const announcements = await listAllAnnouncements();
    return Response.json({ announcements });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load announcements";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response || !gate.user) return gate.response;
  try {
    const body = (await request.json()) as { title?: string; body?: string };
    const announcement = await publishAnnouncement({
      title: body.title || "",
      body: body.body || "",
      createdBy: gate.user.id,
    });
    return Response.json({ ok: true, announcement });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not publish announcement";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireAdmin(request);
  if (gate.response) return gate.response;
  try {
    const body = (await request.json()) as { id?: string; active?: boolean };
    if (!body.id || typeof body.active !== "boolean") {
      return Response.json({ error: "id and active are required" }, { status: 400 });
    }
    const announcement = await setAnnouncementActive(body.id, body.active);
    return Response.json({ ok: true, announcement });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not update announcement";
    return Response.json({ error: message }, { status: 400 });
  }
}
