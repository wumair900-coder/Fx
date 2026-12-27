import { userFromRequest } from "@/lib/auth";
import { getNotificationPrefs, listAlerts, saveNotificationPrefs } from "@/lib/alerts";

export async function GET(request: Request) {
  try {
    const user = await userFromRequest(request);
    const [prefs, alerts] = await Promise.all([getNotificationPrefs(user?.id), listAlerts()]);
    return Response.json({ prefs, alerts });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load alerts";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await userFromRequest(request);
    const body = (await request.json()) as Record<string, unknown>;
    const prefs = await saveNotificationPrefs(user?.id, {
      newLong: typeof body.newLong === "boolean" ? body.newLong : undefined,
      newShort: typeof body.newShort === "boolean" ? body.newShort : undefined,
      tpHit: typeof body.tpHit === "boolean" ? body.tpHit : undefined,
      slHit: typeof body.slHit === "boolean" ? body.slHit : undefined,
      whale: typeof body.whale === "boolean" ? body.whale : undefined,
      highVolume: typeof body.highVolume === "boolean" ? body.highVolume : undefined,
      breakout: typeof body.breakout === "boolean" ? body.breakout : undefined,
      funding: typeof body.funding === "boolean" ? body.funding : undefined,
      browserPush: typeof body.browserPush === "boolean" ? body.browserPush : undefined,
    });
    return Response.json({ ok: true, prefs });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save notification preferences";
    return Response.json({ error: message }, { status: 400 });
  }
}
