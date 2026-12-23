import { describe, expect, it } from "vitest";
import { type DetectedProject, nameMapFor, parseEdits, resolveProjects, storedNames } from "./catalog";

const p = (id: string): DetectedProject => ({
  id,
  folderName: id.split("/").pop()!,
  sessions: 1,
  commits: 0,
  lastActive: null,
  git: true,
  exists: true,
});

const detected = [p("/c/lanternfish"), p("/c/lf-wt/copy"), p("/c/portfolio"), p("/c/Nightjar")];

describe("resolveProjects", () => {
  it("renames, merges into the target's name, and hides", () => {
    const r = resolveProjects(detected, {
      projects: {
        "/c/lanternfish": { name: "LanternFish" },
        "/c/lf-wt/copy": { mergeInto: "/c/lanternfish" },
        "/c/portfolio": { hidden: true },
      },
    });
    expect(r.get("/c/lf-wt/copy")).toEqual({ name: "LanternFish", hidden: false, target: "/c/lanternfish" });
    expect(r.get("/c/portfolio")?.hidden).toBe(true);
    expect(r.get("/c/Nightjar")).toEqual({ name: "Nightjar", hidden: false, target: "/c/Nightjar" });
  });

  it("ignores merge cycles and missing targets", () => {
    const r = resolveProjects(detected, {
      projects: { "/c/lanternfish": { mergeInto: "/c/portfolio" }, "/c/portfolio": { mergeInto: "/c/lanternfish" }, "/c/Nightjar": { mergeInto: "/gone" } },
    });
    expect(r.get("/c/lanternfish")?.target).toBe("/c/lanternfish");
    expect(r.get("/c/Nightjar")?.target).toBe("/c/Nightjar");
  });

  it("follows merge chains and inherits the target's hide", () => {
    const r = resolveProjects(detected, {
      projects: { "/c/lf-wt/copy": { mergeInto: "/c/lanternfish" }, "/c/lanternfish": { mergeInto: "/c/Nightjar" }, "/c/Nightjar": { hidden: true } },
    });
    expect(r.get("/c/lf-wt/copy")).toEqual({ name: "Nightjar", hidden: true, target: "/c/Nightjar" });
  });
});

describe("nameMapFor", () => {
  it("lists renames, hidden spellings and spellings per final name", () => {
    const m = nameMapFor(detected, {
      projects: {
        "/c/lanternfish": { name: "LanternFish" },
        "/c/lf-wt/copy": { mergeInto: "/c/lanternfish" },
        "/c/portfolio": { hidden: true, name: "Old site" },
      },
    });
    expect(m.renames).toEqual([
      { from: "lanternfish", to: "LanternFish" },
      { from: "copy", to: "LanternFish" },
    ]);
    expect(m.hidden.sort()).toEqual(["Old site", "portfolio"]);
    expect(m.spellings.LanternFish).toEqual(["lanternfish", "copy"]);
    expect(JSON.stringify(m)).not.toContain("/c/");
  });
});

describe("projects sharing a folder name", () => {
  // Out of id order on purpose: numbering follows the id, not the catalog order.
  const clash = [p("/z/Foo"), p("/a/Foo"), p("/m/foo"), p("/c/Bar")];

  it("numbers later ones by id, ignoring case, and leaves the rest alone", () => {
    expect(Object.fromEntries(storedNames(clash))).toEqual({ "/a/Foo": "Foo", "/c/Bar": "Bar", "/m/foo": "foo 2", "/z/Foo": "Foo 3" });
    expect(Object.fromEntries(storedNames(detected))).toEqual(Object.fromEntries(detected.map((d) => [d.id, d.folderName])));
  });

  it("hides a numbered duplicate under its stored name and its folder name (fails closed if numbering shifts)", () => {
    const m = nameMapFor(clash, { projects: { "/m/foo": { hidden: true } } });
    expect(m.hidden).toEqual(["foo 2", "foo"]);
    expect(m.renames).toEqual([]);
    expect(m.spellings).toEqual({ Foo: ["Foo"], Bar: ["Bar"], "Foo 3": ["Foo 3"] });
  });

  it("renames a numbered duplicate from its stored name", () => {
    const m = nameMapFor(clash, { projects: { "/z/Foo": { name: "Client app" } } });
    expect(m.renames).toEqual([{ from: "Foo 3", to: "Client app" }]);
    expect(m.spellings["Client app"]).toEqual(["Foo 3"]);
    expect(JSON.stringify(m)).not.toMatch(/\/[azmc]\//);
  });

  it("merges a numbered duplicate into the first", () => {
    const m = nameMapFor(clash, { projects: { "/z/Foo": { mergeInto: "/a/Foo" } } });
    expect(m.renames).toEqual([{ from: "Foo 3", to: "Foo" }]);
    expect(m.spellings.Foo).toEqual(["Foo 3", "Foo"]);
  });
});

describe("parseEdits", () => {
  it("falls back to no edits on bad data", () => {
    expect(parseEdits({ projects: { x: { name: "" } } })).toEqual({ projects: {} });
    expect(parseEdits("nope")).toEqual({ projects: {} });
    expect(parseEdits(undefined)).toEqual({ projects: {} });
  });
});
