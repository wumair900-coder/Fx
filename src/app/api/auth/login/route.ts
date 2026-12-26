import { authenticateUser, createSession, sessionCookie } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; password?: string };
    const user = await authenticateUser(body.email || "", body.password || "");
    const cookie = await createSession(user.id);
    return Response.json({ ok: true, user }, { headers: { "Set-Cookie": sessionCookie(cookie) } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not sign in";
    const status = message.includes("incorrect") ? 401 : 400;
    return Response.json({ error: message }, { status });
  }
}
