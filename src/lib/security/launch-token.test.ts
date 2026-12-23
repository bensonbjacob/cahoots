import { describe, expect, it } from "vitest";
import { checkLaunchToken, getLaunchToken, LAUNCH_TOKEN_HEADER } from "./launch-token";

const withToken = (value?: string) =>
  new Request("http://localhost:3000/x", { headers: value === undefined ? {} : { [LAUNCH_TOKEN_HEADER]: value } });

describe("launch token", () => {
  it("is 32 random bytes as base64url and stable within the process", () => {
    const t = getLaunchToken();
    expect(t).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(getLaunchToken()).toBe(t);
  });

  it("accepts only the exact token", () => {
    const t = getLaunchToken();
    expect(checkLaunchToken(withToken(t))).toBe(true);
    expect(checkLaunchToken(withToken())).toBe(false);
    expect(checkLaunchToken(withToken(""))).toBe(false);
    expect(checkLaunchToken(withToken(t.slice(0, -1)))).toBe(false);
    expect(checkLaunchToken(withToken(`${t}x`))).toBe(false);
    expect(checkLaunchToken(withToken(t.slice(0, -1) + (t.endsWith("A") ? "B" : "A")))).toBe(false);
  });
});
