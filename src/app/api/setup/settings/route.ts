import { safeError } from "@/lib/safe-error";
import { isLocal } from "@/lib/local-request";
import { checkLaunchToken } from "@/lib/security/launch-token";
import { PartialSettingsSchema, saveSettings } from "@/lib/setup/settings";

// No `runtime`/`dynamic` exports: cacheComponents is on, which rejects them. Reading the request
// headers already makes the handlers run per request.

export async function POST(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) {
    return Response.json({ error: "Only this computer can change your settings." }, { status: 403 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Send the settings as JSON." }, { status: 400 });
  }
  const parsed = PartialSettingsSchema.safeParse(body);
  if (!parsed.success) return Response.json({ error: "Those settings aren't valid." }, { status: 400 });
  try {
    return Response.json({ data: saveSettings(parsed.data) });
  } catch (err) {
    console.error("[api/setup/settings]", safeError(err));
    return Response.json({ error: "Couldn't save your settings." }, { status: 500 });
  }
}
