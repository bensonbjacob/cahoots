import { describe, expect, it } from "vitest";
import { SECURITY_HEADERS } from "./security-headers";

const get = (k: string) => SECURITY_HEADERS.find((h) => h.key === k)?.value;

describe("SECURITY_HEADERS", () => {
  it("sets the framing, referrer and sniffing headers", () => {
    expect(get("X-Frame-Options")).toBe("DENY");
    expect(get("Referrer-Policy")).toBe("no-referrer");
    expect(get("X-Content-Type-Options")).toBe("nosniff");
  });
  it("limits the CSP to directives that can't break Next dev", () => {
    const csp = get("Content-Security-Policy") ?? "";
    for (const d of ["frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'", "object-src 'none'"]) {
      expect(csp).toContain(d);
    }
    expect(csp).not.toMatch(/script-src|default-src|style-src|connect-src/);
  });
});
