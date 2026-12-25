import { existsSync } from "node:fs";
import path from "node:path";
import { headers } from "next/headers";

type IdentityResult =
  | { verified: true; name: string; email: string; kind: string }
  | { verified: false; reason: string };

export async function GET(request: Request) {
  await headers();
  const helperPath = path.join(process.cwd(), "cursor", "identity.ts");
  if (!existsSync(helperPath)) {
    return Response.json({
      verified: false,
      reason: "identity_helper_missing",
      name: "",
      email: "",
    });
  }
  const helperId = ["..", "..", "..", "..", "cursor", "identity"].join("/");
  const identityModule = (await import(helperId)) as {
    getIdentity: (request: Request) => Promise<IdentityResult>;
  };
  const identity = await identityModule.getIdentity(request);
  if (!identity.verified) {
    return Response.json({ verified: false, reason: identity.reason, name: "", email: "" }, { status: 401 });
  }
  return Response.json(
    {
      verified: true,
      name: identity.name,
      email: identity.email,
      kind: identity.kind,
    },
    { headers: { "cache-control": "private, no-store" } },
  );
}
