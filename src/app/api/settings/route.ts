import { requireOwner } from "@/lib/auth";
import { getAppSettings, updateAppSettings } from "@/lib/settings";

export async function GET() {
  try {
    const settings = await getAppSettings();
    return Response.json({ settings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load settings";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireOwner(request);
  if (gate.response) return gate.response;
  try {
    const body = (await request.json()) as Parameters<typeof updateAppSettings>[0];
    const settings = await updateAppSettings(body);
    return Response.json({ ok: true, settings });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save settings";
    return Response.json({ error: message }, { status: 400 });
  }
}
