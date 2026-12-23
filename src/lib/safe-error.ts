import { scrubHome } from "@/lib/rag/chunk";
import { redact } from "@/lib/redact";

/** What an API route may log: the message only, redacted, with home folders collapsed to ~. */
export function safeError(err: unknown): string {
  return redact(scrubHome(String(err instanceof Error ? err.message : err))).text;
}
