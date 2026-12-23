import { randomBytes, timingSafeEqual } from "node:crypto";

export const LAUNCH_TOKEN_HEADER = "x-cahoots-token";

// On globalThis so Next dev's module reloads and per-route bundles share one value per process.
const KEY = Symbol.for("cahoots.launchToken");
type Holder = { [KEY]?: string };

/** Random per server process. Only ever handed to pages this server renders; never to an API response, URL or log. */
export function getLaunchToken(): string {
  const g = globalThis as Holder;
  return (g[KEY] ??= randomBytes(32).toString("base64url"));
}

export function checkLaunchToken(req: Request): boolean {
  const sent = req.headers.get(LAUNCH_TOKEN_HEADER);
  if (!sent) return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(getLaunchToken());
  return a.length === b.length && timingSafeEqual(a, b);
}
