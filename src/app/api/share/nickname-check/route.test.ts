import { beforeEach, describe, expect, it, vi } from "vitest";
import { compilePrivateTerms } from "@/lib/redact";

const FIXTURE = compilePrivateTerms(["Zorblax Quimby", "Flenwick"]);
const file = vi.hoisted(() => ({ requirePrivateTerms: vi.fn(), privateTermsLoaded: vi.fn() }));
const idx = vi.hoisted(() => ({ terms: null as unknown }));
vi.mock("@/lib/redact/private-terms-file", () => file);
vi.mock("@/lib/redact", async (orig) => ({ ...(await orig<typeof import("@/lib/redact")>()), getPrivateTerms: () => idx.terms }));

import { POST } from "./route";
import { getLaunchToken, LAUNCH_TOKEN_HEADER } from "@/lib/security/launch-token";

function req(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/share/nickname-check", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", [LAUNCH_TOKEN_HEADER]: getLaunchToken(), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  idx.terms = FIXTURE;
  file.requirePrivateTerms.mockReturnValue(2);
  file.privateTermsLoaded.mockReturnValue(true);
});

describe("POST /api/share/nickname-check", () => {
  it("answers one boolean per nickname", async () => {
    const res = await POST(req({ nicknames: ["Flenwick", "Bluebird", "f l e n w i c k", "zorblax_quimby", ""] }));
    expect(res.status).toBe(200);
    expect((await res.json()).data.blocked).toEqual([true, false, true, true, false]);
  });

  it("blocks a nickname that redaction would change", async () => {
    const res = await POST(req({ nicknames: ["me@example.com"] }));
    expect((await res.json()).data.blocked).toEqual([true]);
  });

  it("never echoes a term or the input", async () => {
    const res = await POST(req({ nicknames: ["Flenwick"] }));
    const text = await res.text();
    expect(text).not.toMatch(/flenwick|zorblax|quimby/i);
  });

  it.each([["not json"], [{}], [{ nicknames: "x" }], [{ nicknames: [1] }], [{ nicknames: ["a".repeat(201)] }], [{ nicknames: Array(201).fill("a") }], [{ nicknames: [], extra: 1 }]])(
    "rejects a bad body with 400",
    async (body) => {
      expect((await POST(req(body))).status).toBe(400);
    },
  );

  it("fails closed with 500 when the terms can't be loaded", async () => {
    file.requirePrivateTerms.mockImplementation(() => {
      throw new Error("private terms file not found: /x/Flenwick");
    });
    const res = await POST(req({ nicknames: ["Bluebird"] }));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toMatch(/flenwick|data\//i);
    expect(JSON.parse(text).data).toBeUndefined();
  });

  it("fails closed when no terms are active", async () => {
    file.privateTermsLoaded.mockReturnValue(false);
    expect((await POST(req({ nicknames: ["Bluebird"] }))).status).toBe(500);
  });

  it("refuses non-local requests, a missing origin and a missing token", async () => {
    expect((await POST(req({ nicknames: [] }, { host: "example.com" }))).status).toBe(403);
    expect((await POST(req({ nicknames: [] }, { origin: "http://evil.test" }))).status).toBe(403);
    expect((await POST(req({ nicknames: [] }, { [LAUNCH_TOKEN_HEADER]: "wrong" }))).status).toBe(403);
  });
});
