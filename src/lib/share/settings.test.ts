import { describe, expect, it } from "vitest";
import { codenamesFor } from "./codenames";
import { aliasesFor, carryShareSettings, DEFAULT_SETTINGS, loadSettings, nicknameProblems, saveSettings, SETTINGS_KEY } from "./settings";

const store = (raw: string | null) => ({ getItem: (k: string) => (k === SETTINGS_KEY ? raw : null) });

describe("loadSettings", () => {
  it("falls back to defaults on missing, bad JSON or wrong shapes", () => {
    expect(loadSettings(store(null))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(store("{not json"))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(store(JSON.stringify({ hidden: "Nightjar" })))).toEqual(DEFAULT_SETTINGS);
    expect(loadSettings(undefined)).toEqual(DEFAULT_SETTINGS);
  });

  it("fills missing fields and ignores unknown ones", () => {
    expect(loadSettings(store(JSON.stringify({ hidden: ["A"], extra: 1 })))).toEqual({ excluded: [], hidden: ["A"], nicknames: {} });
  });

  it("round-trips through saveSettings", () => {
    let saved: string | null = null;
    saveSettings({ excluded: ["streak"], hidden: ["A"], nicknames: { A: "The client app" } }, { setItem: (_k, v) => (saved = v) });
    expect(loadSettings(store(saved))).toEqual({ excluded: ["streak"], hidden: ["A"], nicknames: { A: "The client app" } });
  });
});

describe("aliasesFor", () => {
  it("uses the typed nickname, or the codename when it's blank", () => {
    const s = { excluded: [], hidden: ["A", "B"], nicknames: { A: "  The client app ", B: "   " } };
    const codes = codenamesFor(["A", "B", "C"]);
    expect(aliasesFor(s, ["A", "B", "C"])).toEqual([
      { project: "A", nickname: "The client app" },
      { project: "B", nickname: codes.get("B") },
    ]);
  });

  it("ignores hidden projects that no longer appear on any card", () => {
    expect(aliasesFor({ excluded: [], hidden: ["Gone"], nicknames: {} }, ["A"])).toEqual([]);
  });
});

describe("nicknameProblems", () => {
  const base = { excluded: [], hidden: ["Nightjar", "LanternFish"], nicknames: {} as Record<string, string> };
  const projects = ["Nightjar", "LanternFish", "Cahoots"];

  it("is empty for distinct, safe nicknames", () => {
    expect(nicknameProblems({ ...base, nicknames: { Nightjar: "Client app", LanternFish: "Field tool" } }, projects)).toEqual({});
  });

  it("flags a nickname that repeats another nickname or a real project name", () => {
    expect(nicknameProblems({ ...base, nicknames: { Nightjar: "Same", LanternFish: "same" } }, projects)).toHaveProperty("LanternFish");
    expect(nicknameProblems({ ...base, nicknames: { Nightjar: "Cahoots" } }, projects)).toHaveProperty("Nightjar");
  });

  it("flags a nickname that contains a hidden project's real name", () => {
    expect(nicknameProblems({ ...base, nicknames: { Nightjar: "LanternFish 2" } }, projects)).toHaveProperty("Nightjar");
  });
});

describe("carryShareSettings", () => {
  const s = { excluded: ["intro"], hidden: ["lanternfish", "Copperline"], nicknames: { lanternfish: "Weather", Copperline: "" } };

  it("moves a renamed project's hidden flag and nickname to its new name", () => {
    expect(carryShareSettings(s, [{ from: "lanternfish", to: "LanternFish" }])).toEqual({
      excluded: ["intro"],
      hidden: ["Copperline", "LanternFish"],
      nicknames: { Copperline: "", LanternFish: "Weather" },
    });
  });

  it("a merged hidden project hides what it was merged into, keeping that project's own nickname", () => {
    const t = { ...s, nicknames: { ...s.nicknames, Hub: "Mine" } };
    const out = carryShareSettings(t, [{ from: "lanternfish", to: "Hub" }]);
    expect(out.hidden).toContain("Hub");
    expect(out.nicknames.Hub).toBe("Mine");
  });

  it("handles two projects swapping names", () => {
    const out = carryShareSettings(s, [
      { from: "lanternfish", to: "Copperline" },
      { from: "Copperline", to: "lanternfish" },
    ]);
    expect(out.hidden.sort()).toEqual(["Copperline", "lanternfish"]);
    expect(out.nicknames).toEqual({ Copperline: "Weather" });
  });

  it("returns the same settings when nothing was renamed", () => {
    expect(carryShareSettings(s, [{ from: "a", to: "a" }])).toBe(s);
  });
});
