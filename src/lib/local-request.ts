// Shared by every API route that reads or changes things on this computer.
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const LOOPBACK_ADDR = /^(?:127(?:\.\d{1,3}){3}|::1|::ffff:127(?:\.\d{1,3}){3})$/;

function hostOf(value: string): URL | null {
  try {
    return new URL(`http://${value}`);
  } catch {
    return null;
  }
}

/**
 * Folder paths and the rebuild are for this machine only. The real protection is the server
 * listening on 127.0.0.1 (`next dev -H 127.0.0.1`); these headers can be forged by anything that
 * can reach the port, so they only turn away browsers on other sites. Next fills x-forwarded-for
 * with the socket address when it's absent, so it's allowed when every hop is loopback. Saves
 * must carry an Origin (browsers always send one on POST) matching this host.
 */
export function isLocal(req: Request, { requireOrigin = false } = {}): boolean {
  const host = hostOf(req.headers.get("host") ?? "");
  if (!host || !LOOPBACK_HOSTS.has(host.hostname)) return false;
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded && !forwarded.split(",").every((a) => LOOPBACK_ADDR.test(a.trim()))) return false;
  const origin = req.headers.get("origin");
  if (!origin && requireOrigin) return false;
  if (origin) {
    try {
      const o = new URL(origin);
      if (o.protocol !== "http:" || o.host !== host.host) return false;
    } catch {
      return false;
    }
  }
  return true;
}
