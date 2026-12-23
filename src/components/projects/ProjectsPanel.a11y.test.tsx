// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "@/lib/share/settings";
import { ProjectsPanel } from "./ProjectsPanel";

afterEach(cleanup);

const catalog = [{ id: "/Users/sam/Developer/app", folderName: "app", sessions: 3, commits: 1, lastActive: "2026-10-03T15:00:00Z", git: true, exists: true }];
const fetcher = (async () => new Response(JSON.stringify({ data: { catalog, edits: { projects: {} } } }))) as unknown as typeof fetch;

describe("ProjectsPanel focus and status", () => {
  it("wraps Tab at both ends of the dialog", async () => {
    render(
      <>
        <button type="button">behind</button>
        <ProjectsPanel onClose={vi.fn()} settings={DEFAULT_SETTINGS} onSettings={vi.fn()} fetcher={fetcher} />
        <button type="button">after</button>
      </>,
    );
    await screen.findByRole("textbox");
    const dialog = screen.getByRole("dialog");
    const items = [...dialog.querySelectorAll<HTMLElement>("button, input")].filter((el) => !el.matches(":disabled"));
    items[items.length - 1].focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(items[0]);
    await userEvent.tab({ shift: true });
    expect(document.activeElement).toBe(items[items.length - 1]);
  });

  it("keeps the status region rendered and out of display:none", () => {
    render(<ProjectsPanel onClose={vi.fn()} settings={DEFAULT_SETTINGS} onSettings={vi.fn()} fetcher={fetcher} />);
    expect(screen.getByRole("status")).toBeTruthy();
    const css = readFileSync("src/components/projects/projects.css", "utf8");
    expect(css).not.toMatch(/\.projects-status:empty\s*\{[^}]*display:\s*none/);
  });

  it("keeps focus on Save while saving, ignores a second press, and announces a name clash", async () => {
    let finish!: (r: Response) => void;
    const get = { data: { catalog: [...catalog, { ...catalog[0], id: "/Users/sam/Developer/other", folderName: "other" }], edits: { projects: {} } } };
    const f = vi.fn(async (_u: string, init?: RequestInit) =>
      init?.method === "POST" ? new Promise<Response>((r) => (finish = r)) : new Response(JSON.stringify(get)),
    ) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
    const user = userEvent.setup();
    render(<ProjectsPanel onClose={vi.fn()} settings={DEFAULT_SETTINGS} onSettings={vi.fn()} onSaved={vi.fn()} fetcher={f} />);
    const other = await screen.findByLabelText("Name for other");
    await user.clear(other);
    await user.type(other, "app");
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((a) => /also called app/i.test(a.textContent ?? ""))).toBe(true);
    await user.clear(other);
    await user.type(other, "other2");
    expect(screen.queryByRole("alert")).toBeNull();

    const save = screen.getByRole("button", { name: "Save" });
    await user.click(save);
    expect(document.activeElement).toBe(save);
    expect(save.getAttribute("aria-busy")).toBe("true");
    expect(save.getAttribute("aria-disabled")).toBe("true");
    await user.click(save);
    expect(f.mock.calls.filter((c) => (c[1] as RequestInit | undefined)?.method === "POST")).toHaveLength(1);
    finish(new Response(JSON.stringify({ data: { ok: true } })));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Saved/));
  });
});
