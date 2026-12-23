import { beforeEach, describe, expect, it, vi } from "vitest";

const t = vi.hoisted(() => ({ readTerms: vi.fn(), saveNoTerms: vi.fn(), saveTerms: vi.fn() }));
vi.mock("@/lib/setup/terms", () => t);

import { GET, POST } from "./route";
import { getLaunchToken, LAUNCH_TOKEN_HEADER } from "@/lib/security/launch-token";

const req = (method: "GET" | "POST", body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/setup/terms", {
    method,
    headers: { host: "localhost:3000", "x-cahoots": "1", [LAUNCH_TOKEN_HEADER]: getLaunchToken(), ...(method === "POST" ? { origin: "http://localhost:3000" } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  t.readTerms.mockReturnValue({ state: "ok", count: 2, terms: ["Jane Doe", "Springfield"] });
  t.saveTerms.mockReturnValue({ count: 2 });
});

describe("terms route", () => {
  it("GET returns the user's own terms to this computer only", async () => {
    expect(await (await GET(req("GET"))).json()).toEqual({ data: { count: 2, terms: ["Jane Doe", "Springfield"] } });
    expect((await GET(req("GET", undefined, { host: "example.com" }))).status).toBe(403);
  });

  it("GET refuses a request without the X-Cahoots header", async () => {
    expect((await GET(req("GET", undefined, { "x-cahoots": "" }))).status).toBe(403);
  });

  it("refuses a missing or wrong launch token", async () => {
    expect((await GET(req("GET", undefined, { [LAUNCH_TOKEN_HEADER]: "" }))).status).toBe(403);
    expect((await GET(req("GET", undefined, { [LAUNCH_TOKEN_HEADER]: "wrong" }))).status).toBe(403);
    expect((await POST(req("POST", { none: true }, { [LAUNCH_TOKEN_HEADER]: "" }))).status).toBe(403);
    expect((await POST(req("POST", { none: true }, { [LAUNCH_TOKEN_HEADER]: "wrong" }))).status).toBe(403);
    expect(t.saveNoTerms).not.toHaveBeenCalled();
  });

  it("POST terms saves them", async () => {
    const res = await POST(req("POST", { terms: ["Jane Doe", "Springfield"] }));
    expect(await res.json()).toEqual({ data: { count: 2 } });
    expect(t.saveTerms).toHaveBeenCalledWith(["Jane Doe", "Springfield"]);
  });

  it("POST none records the choice", async () => {
    const res = await POST(req("POST", { none: true }));
    expect(res.status).toBe(200);
    expect(t.saveNoTerms).toHaveBeenCalled();
    expect(t.saveTerms).not.toHaveBeenCalled();
  });

  it("returns the parser's reason as a 400", async () => {
    t.saveTerms.mockReturnValue({ error: "entry 2 is unusable" });
    const res = await POST(req("POST", { terms: ["Springfield", "x"] }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "entry 2 is unusable" });
  });

  it.each([{}, { terms: "a" }, { none: false }, { terms: [], none: true }, "{bad"])("rejects %j", async (body) => {
    expect((await POST(req("POST", body))).status).toBe(400);
  });

  it("POST is local only", async () => {
    expect((await POST(req("POST", { none: true }, { origin: "http://evil.test" }))).status).toBe(403);
  });
});
