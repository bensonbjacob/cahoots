import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ saveSettings: vi.fn() }));
vi.mock("@/lib/setup/settings", async (orig) => ({ ...(await orig<typeof import("@/lib/setup/settings")>()), ...store }));

import { POST } from "./route";
import { getLaunchToken, LAUNCH_TOKEN_HEADER } from "@/lib/security/launch-token";

const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/setup/settings", {
    method: "POST",
    headers: { host: "localhost:3000", origin: "http://localhost:3000", [LAUNCH_TOKEN_HEADER]: getLaunchToken(), ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  store.saveSettings.mockImplementation((p) => ({ model: "claude-sonnet-5-5", range: "year", noPrivateTerms: false, ...p }));
});

describe("settings route", () => {
  it("is local only and needs an origin", async () => {
    expect((await POST(req({ range: "all" }, { host: "example.com" }))).status).toBe(403);
    const noOrigin = new Request("http://localhost:3000/x", { method: "POST", headers: { host: "localhost:3000" }, body: "{}" });
    expect((await POST(noOrigin)).status).toBe(403);
  });

  it("refuses a missing or wrong launch token", async () => {
    expect((await POST(req({ range: "all" }, { [LAUNCH_TOKEN_HEADER]: "" }))).status).toBe(403);
    expect((await POST(req({ range: "all" }, { [LAUNCH_TOKEN_HEADER]: "wrong" }))).status).toBe(403);
    expect(store.saveSettings).not.toHaveBeenCalled();
  });

  it("saves a partial and returns the merged settings", async () => {
    const res = await POST(req({ range: "month" }));
    expect(res.status).toBe(200);
    expect(store.saveSettings).toHaveBeenCalledWith({ range: "month" });
    expect((await res.json()).data.range).toBe("month");
  });

  it.each([{ model: "gpt-9" }, { range: "decade" }, { extra: 1 }, [], "{bad"])("rejects %j", async (body) => {
    expect((await POST(req(body))).status).toBe(400);
    expect(store.saveSettings).not.toHaveBeenCalled();
  });
});
