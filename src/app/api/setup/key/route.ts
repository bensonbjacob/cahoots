import { z } from "zod";
import { isLocal } from "@/lib/local-request";
import { checkLaunchToken } from "@/lib/security/launch-token";
import { deleteKey, saveKey } from "@/lib/setup/keystore";
import { verifyAnthropicKey } from "@/lib/setup/verify-key";

// No `runtime`/`dynamic` exports: cacheComponents is on, which rejects them. Reading the request
// headers already makes the handlers run per request.

const KeySchema = z.object({ key: z.string().trim().regex(/^sk-ant-[A-Za-z0-9_-]{20,300}$/) }).strict();

const json = (status: number, error: string) => Response.json({ error }, { status });
const forbidden = () => json(403, "Only this computer can change your key.");

export async function POST(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) return forbidden();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(400, "Send the key as JSON.");
  }
  const parsed = KeySchema.safeParse(body);
  if (!parsed.success) return json(400, "That doesn't look like an Anthropic key. It starts with sk-ant-.");
  const { key } = parsed.data;
  const check = await verifyAnthropicKey(key);
  if (check === "rejected") return json(400, "Anthropic didn't accept that key.");
  if (check === "unreachable") return json(502, "Couldn't reach Anthropic to check the key, so it was not saved. Check your connection and try again.");
  try {
    return Response.json({ data: { source: await saveKey(key) } });
  } catch {
    return json(500, "The key was fine but couldn't be saved on this computer.");
  }
}

export async function DELETE(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) return forbidden();
  try {
    deleteKey();
    return Response.json({ data: { ok: true } });
  } catch {
    return json(500, "Couldn't remove the saved key.");
  }
}
