import { safeError } from "@/lib/safe-error";
import { z } from "zod";
import { isLocal } from "@/lib/local-request";
import { checkLaunchToken } from "@/lib/security/launch-token";
import { readTerms, saveNoTerms, saveTerms } from "@/lib/setup/terms";

// No `runtime`/`dynamic` exports: cacheComponents is on, which rejects them. Reading the request
// headers already makes the handlers run per request.

const BodySchema = z.union([
  z.object({ terms: z.array(z.string().max(200)).max(500) }).strict(),
  z.object({ none: z.literal(true) }).strict(),
]);

const forbidden = () => Response.json({ error: "Only this computer can change your private terms." }, { status: 403 });

// A cross-site page can't add a custom header without a CORS preflight, which this server never approves.
export async function GET(req: Request) {
  if (!isLocal(req) || req.headers.get("x-cahoots") !== "1" || !checkLaunchToken(req)) return forbidden();
  const { count, terms } = readTerms();
  return Response.json({ data: { count, terms } });
}

export async function POST(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) return forbidden();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send the terms as JSON." }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Send { terms: [...] } or { none: true }." }, { status: 400 });
  try {
    if ("none" in parsed.data) {
      saveNoTerms();
      return Response.json({ data: { count: readTerms().count } });
    }
    const saved = saveTerms(parsed.data.terms);
    if ("error" in saved) return Response.json({ error: saved.error }, { status: 400 });
    return Response.json({ data: { count: saved.count } });
  } catch (err) {
    console.error("[api/setup/terms]", safeError(err));
    return Response.json({ error: "Couldn't save your private terms." }, { status: 500 });
  }
}
