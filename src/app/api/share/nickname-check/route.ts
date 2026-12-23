import { z } from "zod";
import { safeError } from "@/lib/safe-error";
import { isLocal } from "@/lib/local-request";
import { checkLaunchToken } from "@/lib/security/launch-token";
import { containsPrivateTerm, getPrivateTerms, redact } from "@/lib/redact";
import { privateTermsLoaded, requirePrivateTerms } from "@/lib/redact/private-terms-file";

// No `runtime`/`dynamic` exports: cacheComponents is on, which rejects them.

const BodySchema = z.object({ nicknames: z.array(z.string().max(200)).max(200) }).strict();

const forbidden = () => Response.json({ error: "Only this computer can check nicknames." }, { status: 403 });

// The answer is one yes/no per nickname: never the terms, and never which one matched.
export async function POST(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) return forbidden();
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send the nicknames as JSON." }, { status: 400 });
  }
  const parsed = BodySchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Send { nicknames: [...] }." }, { status: 400 });
  try {
    requirePrivateTerms();
    if (!privateTermsLoaded()) throw new Error("no private terms loaded");
    const terms = getPrivateTerms();
    const blocked = parsed.data.nicknames.map((n) => containsPrivateTerm(n, terms) || redact(n, { terms }).text !== n);
    return Response.json({ data: { blocked } });
  } catch (err) {
    console.error("[api/share/nickname-check]", safeError(err));
    return Response.json({ error: "Couldn't check nicknames against your private list." }, { status: 500 });
  }
}
