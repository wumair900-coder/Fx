import { ensureChatRoom, listChatRooms } from "@/lib/chat";

export async function GET() {
  try {
    const rooms = await listChatRooms();
    return Response.json({ rooms });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load chat rooms";
    return Response.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { roomId?: string };
    const room = await ensureChatRoom(body.roomId || "");
    return Response.json({ ok: true, room });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not open room";
    return Response.json({ error: message }, { status: 400 });
  }
}
