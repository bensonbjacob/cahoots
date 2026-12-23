import { safeError } from "@/lib/safe-error";
import { isLocal } from "@/lib/local-request";
import { checkLaunchToken } from "@/lib/security/launch-token";
import { getSetupStatus } from "@/lib/setup/status";

// No `runtime`/`dynamic` exports: cacheComponents is on, which rejects them. Reading the request
// headers already makes the handlers run per request.

export async function GET(req: Request) {
  if (!isLocal(req) || !checkLaunchToken(req)) return Response.json({ error: "Only this computer can read your setup." }, { status: 403 });
  try {
    return Response.json({ data: await getSetupStatus() });
  } catch (err) {
    console.error("[api/setup/status]", safeError(err));
    return Response.json({ error: "Couldn't check your setup." }, { status: 500 });
  }
}
