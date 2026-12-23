// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setLaunchToken } from "@/lib/security/launch-token-client";
import { PrimaryLink } from "./PrimaryLink";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const stub = (res: Response | Error) =>
  vi.stubGlobal("fetch", vi.fn(async () => (res instanceof Error ? Promise.reject(res) : res)));

describe("PrimaryLink", () => {
  it("goes to setup when setup is not complete", async () => {
    stub(new Response(JSON.stringify({ data: { complete: false } })));
    render(<PrimaryLink className="x" />);
    await waitFor(() => expect(screen.getByRole("link", { name: "Set up Cahoots" }).getAttribute("href")).toBe("/setup"));
  });
  it("opens the cards when complete, and when the check fails", async () => {
    stub(new Response(JSON.stringify({ data: { complete: true } })));
    const { unmount } = render(<PrimaryLink className="x" />);
    await Promise.resolve();
    expect(screen.getByRole("link", { name: "Open your cards" }).getAttribute("href")).toBe("/montage");
    unmount();
    stub(new Error("offline"));
    render(<PrimaryLink className="x" />);
    await Promise.resolve();
    expect(screen.getByRole("link", { name: "Open your cards" })).toBeTruthy();
  });
  it("sends the launch token with the status check", async () => {
    stub(new Response(JSON.stringify({ data: { complete: true } })));
    setLaunchToken("tok");
    render(<PrimaryLink className="x" />);
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const [, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(init.headers).toEqual({ "x-cahoots-token": "tok" });
    setLaunchToken("");
  });
});
