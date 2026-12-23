import { launchHeaders } from "@/lib/security/launch-token-client";

export async function call<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? "GET",
      headers: { "x-cahoots": "1", ...launchHeaders(), ...(init?.body === undefined ? {} : { "content-type": "application/json" }) },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new Error("Could not reach Cahoots on this computer. Is it still running in your terminal?");
  }
  let json: { data?: T; error?: string } = {};
  try {
    json = await res.json();
  } catch {
    // fall through to the status check
  }
  if (!res.ok) throw new Error(json.error ?? `Something went wrong (${res.status}).`);
  return json.data as T;
}

/** "2026-10-24" as "24 October 2026", in the reader's calendar (no timezone shift). */
export function formatDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}
