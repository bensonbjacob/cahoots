import { describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ getSetupStatus: vi.fn() }));
vi.mock("@/lib/setup/status", () => s);

import { GET } from "./route";
import { getLaunchToken, LAUNCH_TOKEN_HEADER } from "@/lib/security/launch-token";

const req = (headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/setup/status", {
    headers: { host: "localhost:3000", [LAUNCH_TOKEN_HEADER]: getLaunchToken(), ...headers },
  });

describe("status route", () => {
  it("returns the status", async () => {
    s.getSetupStatus.mockResolvedValue({ complete: false });
    expect(await (await GET(req())).json()).toEqual({ data: { complete: false } });
  });

  it("is local only", async () => {
    expect((await GET(req({ host: "example.com" }))).status).toBe(403);
  });

  it("refuses a missing or wrong launch token", async () => {
    s.getSetupStatus.mockClear();
    s.getSetupStatus.mockResolvedValue({ complete: true });
    for (const bad of ["", "wrong"]) expect((await GET(req({ [LAUNCH_TOKEN_HEADER]: bad }))).status).toBe(403);
    expect(s.getSetupStatus).not.toHaveBeenCalled();
  });

  it("turns a failure into a plain 500", async () => {
    s.getSetupStatus.mockRejectedValue(new Error("x"));
    expect((await GET(req())).status).toBe(500);
  });
});
