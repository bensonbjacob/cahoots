import { beforeEach, describe, expect, it, vi } from "vitest";

const ks = vi.hoisted(() => ({ saveKey: vi.fn(), deleteKey: vi.fn() }));
const verify = vi.hoisted(() => ({ verifyAnthropicKey: vi.fn() }));
vi.mock("@/lib/setup/keystore", () => ks);
vi.mock("@/lib/setup/verify-key", () => verify);

import { DELETE, POST } from "./route";
import { getLaunchToken, LAUNCH_TOKEN_HEADER } from "@/lib/security/launch-token";

const KEY = "sk-ant-" + "api03-dummyDUMMY_1234567890";
const req = (method: "POST" | "DELETE", body?: unknown, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3000/api/setup/key", {
    method,
    headers: { host: "localhost:3000", origin: "http://localhost:3000", [LAUNCH_TOKEN_HEADER]: getLaunchToken(), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  verify.verifyAnthropicKey.mockResolvedValue("valid");
  ks.saveKey.mockResolvedValue("keychain");
});

describe("key route", () => {
  it("refuses a missing or wrong launch token", async () => {
    expect((await POST(req("POST", { key: KEY }, { [LAUNCH_TOKEN_HEADER]: "" }))).status).toBe(403);
    expect((await DELETE(req("DELETE", undefined, { [LAUNCH_TOKEN_HEADER]: "wrong" }))).status).toBe(403);
    expect(ks.saveKey).not.toHaveBeenCalled();
    expect(ks.deleteKey).not.toHaveBeenCalled();
  });

  it("is local only", async () => {
    expect((await POST(req("POST", { key: KEY }, { host: "example.com" }))).status).toBe(403);
    expect((await DELETE(req("DELETE", undefined, { origin: "http://evil.test" }))).status).toBe(403);
    expect(ks.saveKey).not.toHaveBeenCalled();
  });

  it("verifies, saves, and never echoes the key", async () => {
    const res = await POST(req("POST", { key: `  ${KEY}\n` }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ data: { source: "keychain" } });
    expect(text).not.toContain(KEY);
    expect(verify.verifyAnthropicKey).toHaveBeenCalledWith(KEY);
    expect(ks.saveKey).toHaveBeenCalledWith(KEY);
  });

  it.each(["", "hello", "sk-ant-short", "sk-ant-" + "a b".repeat(10), 5])("rejects a malformed key %j", async (key) => {
    const res = await POST(req("POST", { key }));
    expect(res.status).toBe(400);
    expect(verify.verifyAnthropicKey).not.toHaveBeenCalled();
  });

  it("rejects bad JSON", async () => {
    expect((await POST(req("POST", "{nope"))).status).toBe(400);
  });

  it("a key Anthropic rejects is not saved", async () => {
    verify.verifyAnthropicKey.mockResolvedValue("rejected");
    const res = await POST(req("POST", { key: KEY }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Anthropic didn't accept that key." });
    expect(ks.saveKey).not.toHaveBeenCalled();
  });

  it("a network failure is a 502 saying it was not saved", async () => {
    verify.verifyAnthropicKey.mockResolvedValue("unreachable");
    const res = await POST(req("POST", { key: KEY }));
    expect(res.status).toBe(502);
    expect((await res.json()).error).toMatch(/not saved/);
    expect(ks.saveKey).not.toHaveBeenCalled();
  });

  it("a save failure does not leak the key", async () => {
    ks.saveKey.mockRejectedValue(new Error(KEY));
    const res = await POST(req("POST", { key: KEY }));
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(KEY);
  });

  it("DELETE removes the stored key", async () => {
    const res = await DELETE(req("DELETE"));
    expect(res.status).toBe(200);
    expect(ks.deleteKey).toHaveBeenCalled();
  });
});
