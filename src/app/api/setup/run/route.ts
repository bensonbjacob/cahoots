import { safeError } from "@/lib/safe-error";
import { isLocal } from "@/lib/local-request";
import { checkLaunchToken } from "@/lib/security/launch-token";
import { RunInProgressError, cancelRun, getProgress, startRun } from "@/lib/setup/pipeline";

// No `runtime`/`dynamic` exports: cacheComponents is on, which rejects them. Reading the request
// headers already makes every handler run per request.

const forbidden = () => Response.json({ error: "Only this computer can run setup." }, { status: 403 });

export async function GET(req: Request) {
  if (!isLocal(req) || !checkLaunchToken(req)) return forbidden();
  return Response.json({ data: getProgress() });
}

export async function POST(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) return forbidden();
  try {
    return Response.json({ data: startRun() });
  } catch (err) {
    if (err instanceof RunInProgressError) return Response.json({ error: "Setup is already running." }, { status: 409 });
    console.error("[api/setup/run]", safeError(err));
    return Response.json({ error: "Couldn't start setup." }, { status: 500 });
  }
}

export async function DELETE(req: Request) {
  if (!isLocal(req, { requireOrigin: true }) || !checkLaunchToken(req)) return forbidden();
  return Response.json({ data: cancelRun() });
}
