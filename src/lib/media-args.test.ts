import { describe, expect, it } from "vitest";
import { checkBase, checkOut } from "./media-args";

describe("checkBase", () => {
  it.each(["http://127.0.0.1:3000", "http://localhost:3000", "http://[::1]:3000"])("allows %s", (b) => {
    expect(checkBase(b)).toBeNull();
  });
  it.each(["http://example.com", "http://127.0.0.1.evil.com", "http://localhost.evil.com", "nonsense", "file:///etc"])("refuses %s", (b) => {
    expect(checkBase(b)).not.toBeNull();
  });
});

describe("checkOut", () => {
  it("refuses the repo root and anything inside it", () => {
    expect(checkOut("/r/repo", "/r/repo")).not.toBeNull();
    expect(checkOut("/r/repo/media", "/r/repo")).not.toBeNull();
  });
  it("allows siblings and outside paths", () => {
    expect(checkOut("/r/repo-media", "/r/repo")).toBeNull();
    expect(checkOut("/tmp/x", "/r/repo")).toBeNull();
  });
});
