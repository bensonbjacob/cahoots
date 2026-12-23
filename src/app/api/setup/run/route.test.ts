import { beforeEach, describe, expect, it, vi } from "vitest";

const pipeline = vi.hoisted(() => {
  class RunInProgressError extends Error {}
  return { RunInProgressError, startRun: vi.fn(), getProgress: vi.fn(), cancelRun: vi.fn() };
});
vi.mock("@/lib/setup/pipeline", () => pipeline);

import { DELETE, GET, POST } from "./route";
import { getLaunchToken, LAUNCH_TOKEN_HEADER } from "@/lib/security/launch-token";

const progress = { state: "running", startedAt: "t", finishedAt: null, steps: [] };

function req(method: "GET" | "POST" | "DELETE", { host = "localhost:3000", origin }: { host?: string; origin?: string | null } = {}) {
  const headers: Record<string, string> = { host, [LAUNCH_TOKEN_HEADER]: getLaunchToken() };
  const o = origin === undefined ? (method === "GET" ? null : "http://localhost:3000") : origin;
  if (o) headers.origin = o;
  return new Request(`http://${host}/api/setup/run`, { method, headers });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("/api/setup/run", () => {
  it("POST starts a run", async () => {
    pipeline.startRun.mockReturnValue(progress);
    const res = await POST(req("POST"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: progress });
  });

  it("GET, POST and DELETE refuse a missing or wrong launch token", async () => {
    const handler = { GET, POST, DELETE };
    for (const bad of ["", "wrong"]) {
      for (const m of ["GET", "POST", "DELETE"] as const) {
        const r = req(m);
        r.headers.set(LAUNCH_TOKEN_HEADER, bad);
        expect((await handler[m](r)).status).toBe(403);
      }
    }
    expect(pipeline.getProgress).not.toHaveBeenCalled();
    expect(pipeline.startRun).not.toHaveBeenCalled();
    expect(pipeline.cancelRun).not.toHaveBeenCalled();
  });

  it("POST returns 409 when a run is in progress", async () => {
    pipeline.startRun.mockImplementation(() => {
      throw new pipeline.RunInProgressError();
    });
    const res = await POST(req("POST"));
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBeTruthy();
  });

  it("GET returns progress", async () => {
    pipeline.getProgress.mockReturnValue(progress);
    expect(await (await GET(req("GET"))).json()).toEqual({ data: progress });
  });

  it("DELETE cancels", async () => {
    pipeline.cancelRun.mockReturnValue({ ...progress, state: "cancelled" });
    expect((await (await DELETE(req("DELETE"))).json()).data.state).toBe("cancelled");
  });

  it("refuses other hosts, and writes without an Origin", async () => {
    expect((await GET(req("GET", { host: "example.com" }))).status).toBe(403);
    expect((await POST(req("POST", { origin: null }))).status).toBe(403);
    expect((await DELETE(req("DELETE", { origin: "http://evil.com" }))).status).toBe(403);
    expect(pipeline.startRun).not.toHaveBeenCalled();
    expect(pipeline.cancelRun).not.toHaveBeenCalled();
  });
});
