import { requireOwner } from "@/lib/auth";
import { getTelegramPublicSettings, saveTelegramSettings, sendTelegramMessage, telegramPayloadHasSecret } from "@/lib/telegram";

export async function GET(request: Request) {
  const gate = await requireOwner(request);
  if (gate.response) return gate.response;
  try {
    const settings = await getTelegramPublicSettings();
    const payload = { settings };
    if (telegramPayloadHasSecret(payload)) {
      return Response.json({ error: "Refusing to return a Telegram secret" }, { status: 500 });
    }
    return Response.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load Telegram settings";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  const gate = await requireOwner(request);
  if (gate.response) return gate.response;
  try {
    const body = (await request.json()) as { botToken?: string; chatId?: string; enabled?: boolean };
    const settings = await saveTelegramSettings(body);
    const payload = { ok: true, settings };
    if (telegramPayloadHasSecret(payload) || (body.botToken && JSON.stringify(payload).includes(body.botToken))) {
      return Response.json({ error: "Refusing to return a Telegram secret" }, { status: 500 });
    }
    return Response.json(payload);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save Telegram settings";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function POST(request: Request) {
  const gate = await requireOwner(request);
  if (gate.response) return gate.response;
  try {
    await sendTelegramMessage("UMAIR_FX test message. Telegram alerts are connected.", { requireEnabled: false });
    return Response.json({ ok: true, sent: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not send Telegram test message";
    return Response.json({ error: message }, { status: 400 });
  }
}
