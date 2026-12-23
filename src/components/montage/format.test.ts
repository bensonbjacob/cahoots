import { describe, expect, it } from "vitest";
import { clock, duration, monthDay, num, plural, toolName, weekday, year, zoned } from "./format";

describe("num", () => {
  it.each([
    [0, "0"],
    [1, "1"],
    [999, "999"],
    [1000, "1,000"],
    [148_903, "148,903"],
    [1_234_567_890, "1,234,567,890"],
    [-1234, "-1,234"],
    [1.5, "2"],
    [999.6, "1,000"],
  ])("%s -> %s", (n, out) => {
    expect(num(n)).toBe(out);
  });
});

describe("plural", () => {
  it("uses the singular only for exactly 1", () => {
    expect(plural(1, "session")).toBe("1 session");
    expect(plural(0, "session")).toBe("0 sessions");
    expect(plural(2, "session")).toBe("2 sessions");
  });

  it("formats large counts with separators", () => {
    expect(plural(21_408, "commit")).toBe("21,408 commits");
  });

  it("takes an irregular plural", () => {
    expect(plural(1, "day", "days in a row")).toBe("1 day");
    expect(plural(3, "day", "days in a row")).toBe("3 days in a row");
  });
});

describe("monthDay / weekday / year", () => {
  it("formats dates without leading zeros", () => {
    expect(monthDay("2026-09-08")).toBe("Sep 8");
    expect(monthDay("2026-01-01")).toBe("Jan 1");
    expect(monthDay("2026-12-31")).toBe("Dec 31");
  });

  it("names the weekday of the calendar date", () => {
    expect(weekday("2026-09-18")).toBe("Friday");
    expect(weekday("2026-10-14")).toBe("Wednesday");
    expect(weekday("2024-02-29")).toBe("Thursday");
  });

  it("is unaffected by DST change days", () => {
    expect(weekday("2026-03-08")).toBe("Sunday");
    expect(monthDay("2026-03-08")).toBe("Mar 8");
    expect(weekday("2026-11-01")).toBe("Sunday");
    expect(monthDay("2026-11-01")).toBe("Nov 1");
  });

  it("reads the year", () => {
    expect(year("2026-10-14")).toBe(2026);
    expect(year("1999-12-31")).toBe(1999);
  });
});

describe("clock", () => {
  it.each([
    ["00:00", "12:00", "am"],
    ["00:07", "12:07", "am"],
    ["03:47", "3:47", "am"],
    ["04:59", "4:59", "am"],
    ["11:59", "11:59", "am"],
    ["12:00", "12:00", "pm"],
    ["13:05", "1:05", "pm"],
    ["23:59", "11:59", "pm"],
  ])("%s -> %s %s", (hhmm, time, period) => {
    expect(clock(hhmm)).toEqual({ time, period });
  });
});

describe("zoned", () => {
  it("returns local date and time in the zone", () => {
    expect(zoned("2026-10-04T07:47:12.000Z", "America/New_York")).toEqual({ date: "2026-10-04", hhmm: "03:47" });
    expect(zoned("2026-10-04T08:47:12.000Z", "UTC")).toEqual({ date: "2026-10-04", hhmm: "08:47" });
  });

  it("renders local midnight as 00, not 24", () => {
    expect(zoned("2026-10-14T04:00:00Z", "America/New_York")).toEqual({ date: "2026-10-14", hhmm: "00:00" });
    expect(zoned("2026-10-14T00:00:00Z", "UTC")).toEqual({ date: "2026-10-14", hhmm: "00:00" });
  });

  it("moves the date back across midnight", () => {
    expect(zoned("2026-10-01T02:00:00Z", "America/New_York")).toEqual({ date: "2026-09-30", hhmm: "22:00" });
  });

  it("handles the spring-forward gap", () => {
    expect(zoned("2026-03-08T06:59:00Z", "America/New_York")).toEqual({ date: "2026-03-08", hhmm: "01:59" });
    expect(zoned("2026-03-08T07:00:00Z", "America/New_York")).toEqual({ date: "2026-03-08", hhmm: "03:00" });
  });

  it("handles the repeated fall-back hour", () => {
    expect(zoned("2026-11-01T05:30:00Z", "America/New_York")).toEqual({ date: "2026-11-01", hhmm: "01:30" });
    expect(zoned("2026-11-01T06:30:00Z", "America/New_York")).toEqual({ date: "2026-11-01", hhmm: "01:30" });
  });

  it("handles half-hour offsets", () => {
    expect(zoned("2026-10-14T00:00:00Z", "Asia/Kolkata")).toEqual({ date: "2026-10-14", hhmm: "05:30" });
  });
});

describe("duration", () => {
  it.each([
    [0, 0, 0],
    [29_999, 0, 0],
    [30_000, 0, 1],
    [60_000, 0, 1],
    [59 * 60_000, 0, 59],
    [3_600_000, 1, 0],
    [5_370_000, 1, 30],
    [22_320_000, 6, 12],
    [100 * 3_600_000, 100, 0],
  ])("%s ms -> %sh %sm", (ms, h, m) => {
    expect(duration(ms)).toEqual({ h, m });
  });
});

describe("toolName", () => {
  it("keeps built-in tool names", () => {
    expect(toolName("Bash")).toBe("Bash");
    expect(toolName("")).toBe("");
  });

  it("shortens MCP tool names and marks them", () => {
    expect(toolName("mcp__claude-in-chrome__computer")).toBe("computer (MCP)");
    expect(toolName("mcp__fs__read_text_file")).toBe("read text file (MCP)");
  });

  it("leaves malformed MCP names alone", () => {
    expect(toolName("mcp__server")).toBe("mcp__server");
    expect(toolName("mcp____x")).toBe("mcp____x");
  });
});
