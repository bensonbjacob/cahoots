// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DetectedProject, ProjectEdits } from "@/lib/projects/catalog";
import { DEFAULT_SETTINGS, type ShareSettings } from "@/lib/share/settings";
import { editsFrom, ProjectsPanel, renamesBetween, shortFolder } from "./ProjectsPanel";

const project = (over: Partial<DetectedProject> & { id: string }): DetectedProject => ({
  folderName: over.id.split("/").pop()!,
  sessions: 10,
  commits: 0,
  lastActive: "2026-10-03T15:00:00Z",
  git: true,
  exists: true,
  ...over,
});

const CATALOG: DetectedProject[] = [
  project({ id: "/Users/sam/Developer/lanternfish", sessions: 214, commits: 1203 }),
  project({ id: "/Users/sam/Developer/lf-wt/copy", sessions: 30, commits: 0, exists: false }),
  project({ id: "/home/kim/code/notes", sessions: 1, commits: 0, lastActive: null, git: false }),
];

type Reply = { status?: number; body: unknown };

function fakeFetch(get: Reply, post: Reply = { body: { data: { ok: true, projects: 3 } } }) {
  return vi.fn(async (_url: string, init?: RequestInit) => {
    const r = init?.method === "POST" ? post : get;
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

function setup(opts: { catalog?: DetectedProject[]; edits?: ProjectEdits; get?: Reply; post?: Reply; settings?: ShareSettings } = {}) {
  const get = opts.get ?? { body: { data: { catalog: opts.catalog ?? CATALOG, edits: opts.edits ?? { projects: {} } } } };
  const fetcher = fakeFetch(get, opts.post);
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const onSettings = vi.fn();
  render(
    <ProjectsPanel
      onClose={onClose}
      onSaved={onSaved}
      onSettings={onSettings}
      settings={opts.settings ?? DEFAULT_SETTINGS}
      fetcher={fetcher}
    />,
  );
  return { fetcher, onClose, onSaved, onSettings, user: userEvent.setup() };
}

const rows = () => screen.getAllByRole("listitem");
const save = () => screen.getByRole("button", { name: "Save" });
const posted = (fetcher: ReturnType<typeof fakeFetch>) =>
  JSON.parse((fetcher.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === "POST")![1] as RequestInit).body as string);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("shortFolder", () => {
  it("swaps any user's home folder for ~", () => {
    expect(shortFolder("/Users/sam/Developer/app")).toBe("~/Developer/app");
    expect(shortFolder("/home/kim/code/x")).toBe("~/code/x");
    expect(shortFolder("/Users/sam")).toBe("~");
    expect(shortFolder("/opt/work/app")).toBe("/opt/work/app");
    expect(shortFolder("/Users/samuel-x/a")).toBe("~/a");
  });
});

describe("ProjectsPanel: loading", () => {
  it("says it is loading, then lists projects busiest first", async () => {
    setup();
    expect(screen.getByText("Loading your projects…")).toBeTruthy();
    await screen.findByLabelText("Name for lanternfish");
    expect(rows().map((r) => within(r).getByRole("textbox").getAttribute("placeholder"))).toEqual(["lanternfish", "copy", "notes"]);
  });

  it("shows counts, last active date, the short folder and a deleted folder", async () => {
    setup();
    await screen.findByLabelText("Name for lanternfish");
    const [lantern, copy, notes] = rows();
    expect(lantern.textContent).toContain("214 sessions · 1,203 commits");
    expect(lantern.textContent).toContain("last active Oct 3, 2026");
    expect(lantern.textContent).toContain("~/Developer/lanternfish");
    expect(lantern.textContent).not.toContain("folder deleted");
    expect(copy.textContent).toContain("30 sessions");
    expect(copy.textContent).not.toContain("commit");
    expect(copy.textContent).toContain("folder deleted");
    expect(notes.textContent).toContain("~/code/notes");
    expect(notes.textContent).not.toContain("last active");
    expect(document.body.textContent).not.toMatch(/\/Users\/sam|\/home\/kim/);
  });

  it("shows the error and a Close when loading fails", async () => {
    const { onClose, user } = setup({ get: { status: 500, body: { error: "Couldn't read your projects." } } });
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't read your projects.");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("starts from the saved edits", async () => {
    setup({
      edits: { projects: { "/Users/sam/Developer/lanternfish": { name: "LanternFish" }, "/Users/sam/Developer/lf-wt/copy": { mergeInto: "/Users/sam/Developer/lanternfish" } } },
    });
    expect(((await screen.findByLabelText("Name for lanternfish")) as HTMLInputElement).value).toBe("LanternFish");
    expect(rows()[1].textContent).toContain("copy counts as LanternFish");
  });
});

describe("ProjectsPanel: editing", () => {
  it("Save is off until something changes", async () => {
    const { user } = setup();
    await user.clear(await screen.findByLabelText("Name for lanternfish"));
    await user.type(screen.getByLabelText("Name for lanternfish"), "LanternFish");
    expect((save() as HTMLButtonElement).disabled).toBe(false);
    await user.clear(screen.getByLabelText("Name for lanternfish"));
    expect((save() as HTMLButtonElement).disabled).toBe(true);
  });

  it("limits names to 60 characters", async () => {
    setup();
    expect((await screen.findByLabelText("Name for lanternfish")).getAttribute("maxlength")).toBe("60");
  });

  it("blocks two visible projects with the same name, until one is merged", async () => {
    const { user } = setup();
    await user.clear(await screen.findByLabelText("Name for copy"));
    await user.type(screen.getByLabelText("Name for copy"), "Lanternfish");
    expect(screen.getAllByText("Another project is also called Lanternfish. Rename one, or merge them.")).toHaveLength(1);
    expect(screen.getAllByText(/Another project is also called/)).toHaveLength(2);
    expect((save() as HTMLButtonElement).disabled).toBe(true);
    await user.selectOptions(screen.getByLabelText("Merge Lanternfish into another project", { selector: "select" }), "lanternfish");
    expect(screen.queryByText(/Another project is also called/)).toBeNull();
    expect((save() as HTMLButtonElement).disabled).toBe(false);
  });

  it("a hidden project doesn't clash", async () => {
    const { user } = setup();
    await user.clear(await screen.findByLabelText("Name for copy"));
    await user.type(screen.getByLabelText("Name for copy"), "lanternfish");
    await user.click(screen.getAllByRole("switch", { name: "Hide lanternfish" })[1]);
    expect(screen.queryByText(/Another project is also called/)).toBeNull();
  });

  it("merge lists only projects that aren't merged, and Undo brings the row back", async () => {
    const { user } = setup();
    await screen.findByLabelText("Name for lanternfish");
    const merge = screen.getByLabelText("Merge copy into another project") as HTMLSelectElement;
    expect([...merge.options].map((o) => o.text)).toEqual(["Merge into…", "lanternfish", "notes"]);
    await user.selectOptions(merge, "/Users/sam/Developer/lanternfish");
    expect(rows()[1].textContent).toContain("copy counts as lanternfish");
    const notesMerge = screen.getByLabelText("Merge notes into another project") as HTMLSelectElement;
    expect([...notesMerge.options].map((o) => o.text)).toEqual(["Merge into…", "lanternfish"]);
    await user.click(within(rows()[1]).getByRole("button", { name: "Undo merge" }));
    expect(screen.getByLabelText("Name for copy")).toBeTruthy();
  });

  it("hide greys the row and Undo unhides it", async () => {
    const { user } = setup();
    await screen.findByLabelText("Name for notes");
    await user.click(screen.getByRole("switch", { name: "Hide notes" }));
    expect(rows()[2].getAttribute("data-off")).toBe("true");
    expect(rows()[2].textContent).toContain("Hidden");
    await user.click(within(rows()[2]).getByRole("button", { name: "Undo hide" }));
    expect(rows()[2].getAttribute("data-off")).toBeNull();
  });

  it("tells you a project hidden when loaded needs ingest again once you un-hide it", async () => {
    const note = /Its sessions weren’t read while it was hidden\. After saving, run ingest again to bring it into your story cards\./;
    const { user } = setup({ edits: { projects: { "/home/kim/code/notes": { hidden: true } } } });
    await screen.findByLabelText("Name for lanternfish");
    expect(screen.queryByText(note)).toBeNull();
    await user.click(within(rows()[2]).getByRole("button", { name: "Undo hide" }));
    expect(within(rows()[2]).getByText(note)).toBeTruthy();
    expect(within(rows()[0]).queryByText(note)).toBeNull();
  });

  it("gives no ingest note for a project that was never hidden", async () => {
    const { user } = setup();
    await screen.findByLabelText("Name for notes");
    await user.click(screen.getByRole("switch", { name: "Hide notes" }));
    await user.click(within(rows()[2]).getByRole("button", { name: "Undo hide" }));
    expect(screen.queryByText(/run ingest again/)).toBeNull();
  });

  it("Escape closes", async () => {
    const { onClose, user } = setup();
    await screen.findByLabelText("Name for lanternfish");
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalled();
  });
});

describe("ProjectsPanel: saving", () => {
  it("posts only the changes, locks the form while rebuilding, then reloads", async () => {
    let finish!: (r: Response) => void;
    const { fetcher, onSaved, user } = setup();
    fetcher.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method === "POST"
        ? new Promise<Response>((r) => (finish = r))
        : new Response(JSON.stringify({ data: { catalog: CATALOG, edits: { projects: {}, notesRoots: ["/x"] } } })),
    );
    // The first GET ran before the mock was swapped; reopen with the new one.
    cleanup();
    render(<ProjectsPanel onClose={vi.fn()} onSaved={onSaved} onSettings={vi.fn()} settings={DEFAULT_SETTINGS} fetcher={fetcher} />);
    await user.clear(await screen.findByLabelText("Name for lanternfish"));
    await user.type(screen.getByLabelText("Name for lanternfish"), "LanternFish");
    await user.selectOptions(screen.getByLabelText("Merge copy into another project"), "/Users/sam/Developer/lanternfish");
    await user.click(screen.getByRole("switch", { name: "Hide notes" }));
    await user.click(save());

    expect(screen.getByRole("status").textContent).toBe("Rebuilding your stats…");
    expect(screen.getByLabelText("Name for lanternfish").matches(":disabled")).toBe(true);
    expect(posted(fetcher)).toEqual({
      notesRoots: ["/x"],
      projects: {
        "/Users/sam/Developer/lanternfish": { name: "LanternFish" },
        "/Users/sam/Developer/lf-wt/copy": { mergeInto: "/Users/sam/Developer/lanternfish" },
        "/home/kim/code/notes": { hidden: true },
      },
    });
    expect(onSaved).not.toHaveBeenCalled();
    finish(new Response(JSON.stringify({ data: { ok: true, projects: 2 } })));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("shows the server's error and unlocks the form", async () => {
    const { onSaved, user } = setup({ post: { status: 400, body: { error: "Two projects can't share a name." } } });
    await user.clear(await screen.findByLabelText("Name for lanternfish"));
    await user.type(screen.getByLabelText("Name for lanternfish"), "LanternFish");
    await user.click(save());
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Couldn't save: Two projects can't share a name."));
    expect(screen.getByLabelText("Name for lanternfish").matches(":disabled")).toBe(false);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("moves Share's hidden flag and nickname to the new name", async () => {
    const settings = { excluded: [], hidden: ["lanternfish"], nicknames: { lanternfish: "Skylark" } };
    const { onSettings, onSaved, user } = setup({ settings });
    await user.clear(await screen.findByLabelText("Name for lanternfish"));
    await user.type(screen.getByLabelText("Name for lanternfish"), "LanternFish");
    await user.click(save());
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(onSettings).toHaveBeenCalledWith({ excluded: [], hidden: ["LanternFish"], nicknames: { LanternFish: "Skylark" } });
  });

  it("drops edits for projects no longer found, which the server would refuse", () => {
    const base = { projects: { "/gone": { name: "Old" } }, notesRoots: ["/n"] };
    expect(editsFrom(CATALOG.slice(0, 1), { [CATALOG[0].id]: { name: "", hidden: false, mergeInto: "" } }, base)).toEqual({
      projects: {},
      notesRoots: ["/n"],
    });
  });

  it("a second folder with the same name defaults to its stored name, so leaving it saves no edit", () => {
    const twins = [project({ id: "/a/Foo" }), project({ id: "/b/Foo" })];
    const drafts = { "/a/Foo": { name: "Foo", hidden: false, mergeInto: "" }, "/b/Foo": { name: "Foo 2", hidden: true, mergeInto: "" } };
    expect(editsFrom(twins, drafts, { projects: {} })).toEqual({ projects: { "/b/Foo": { hidden: true } } });
  });

  it("starts a second folder with the same name as its stored name, with no clash", async () => {
    const twins = [project({ id: "/Users/sam/a/Foo" }), project({ id: "/Users/sam/b/Foo", sessions: 5 })];
    setup({ catalog: twins });
    expect(((await screen.findAllByLabelText("Name for Foo")) as HTMLInputElement[]).map((i) => i.value)).toEqual(["Foo", "Foo 2"]);
    expect(screen.queryByText(/Another project is also called/)).toBeNull();
  });

  it("a merge renames the merged project to its target's name", () => {
    const after = { projects: { [CATALOG[1].id]: { mergeInto: CATALOG[0].id } } };
    expect(renamesBetween(CATALOG, { projects: {} }, after)).toEqual([{ from: "copy", to: "lanternfish" }]);
  });
});

describe("name boxes", () => {
  it("start filled with the current name, not a grey placeholder", async () => {
    setup({ edits: { projects: { "/Users/sam/Developer/lanternfish": { name: "LanternFish" } } } });
    expect(await screen.findByLabelText("Name for lanternfish")).toHaveProperty("value", "LanternFish");
    expect(screen.getByLabelText("Name for notes")).toHaveProperty("value", "notes");
  });
});
