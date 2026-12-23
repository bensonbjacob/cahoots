import { describe, expect, it } from "vitest";
import { errorCopy } from "./error-copy";

describe("errorCopy", () => {
  it("asks for stats when the file is missing", () => {
    const c = errorCopy({ ok: false, reason: "missing" });
    expect(c.heading).toBe("No stats on this machine yet.");
    expect(c.body).toContain("data/stats.json");
    expect(c.body).toContain("in the browser");
    expect(c.command).toBe("pnpm stats");
  });

  it("explains invalid stats with the fixed detail", () => {
    const c = errorCopy({ ok: false, reason: "invalid", detail: "It isn't valid JSON." });
    expect(c.heading).toBe("The stats file couldn't be read.");
    expect(c.body).toBe(
      "data/stats.json isn't valid stats output (It isn't valid JSON.). Generate it again, then reload:",
    );
    expect(c.command).toBe("pnpm stats");
  });

  it("gives the private-terms file its own message and no stats command", () => {
    const c = errorCopy({ ok: false, reason: "private-terms" });
    expect(c.heading).toBe("Your private terms file couldn't be used.");
    expect(c.body).toContain("data/private-terms.txt");
    expect(c.body).not.toContain("stats.json");
    expect(c.body).not.toContain("isn't valid stats output");
    expect(c.command).toBeNull();
  });
});
