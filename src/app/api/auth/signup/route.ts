import { createSession, createUser, sessionCookie } from "@/lib/auth";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { email?: string; password?: string; name?: string };
    const user = await createUser({
      email: body.email || "",
      password: body.password || "",
      name: body.name || "",
    });
    const cookie = await createSession(user.id);
    return Response.json({ ok: true, user }, { headers: { "Set-Cookie": sessionCookie(cookie) } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create account";
    return Response.json({ error: message }, { status: 400 });
  }
}
