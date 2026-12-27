import { listActiveAnnouncements } from "@/lib/announcements";
import { getNotificationSettings } from "@/lib/admin";

export async function GET() {
  try {
    const settings = await getNotificationSettings();
    const announcements = settings.announcements ? await listActiveAnnouncements() : [];
    return Response.json({ announcements, enabled: settings.announcements });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load announcements";
    return Response.json({ error: message, announcements: [] }, { status: 500 });
  }
}
