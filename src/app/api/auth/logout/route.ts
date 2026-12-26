import { clearSessionCookie, cookieFromRequest, destroySession } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    await destroySession(cookieFromRequest(request));
    return Response.json({ ok: true }, { headers: { "Set-Cookie": clearSessionCookie() } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not sign out";
    return Response.json({ error: message }, { status: 500 });
  }
}
