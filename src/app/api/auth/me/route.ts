import { userFromRequest } from "@/lib/auth";

export async function GET(request: Request) {
  try {
    const user = await userFromRequest(request);
    return Response.json({ user });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read session";
    return Response.json({ error: message, user: null }, { status: 500 });
  }
}
