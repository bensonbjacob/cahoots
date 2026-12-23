// Formatting done by hand (not toLocaleDateString) so server and browser always render the same text.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function num(n: number): string {
  return Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${num(n)} ${n === 1 ? one : many}`;
}

function ymd(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return { y, m, d, weekday: new Date(Date.UTC(y, m - 1, d)).getUTCDay() };
}

/** "2026-09-18" -> "Sep 18" */
export function monthDay(date: string): string {
  const { m, d } = ymd(date);
  return `${MONTHS[m - 1]} ${d}`;
}

/** "2026-09-18" -> "Friday" */
export function weekday(date: string): string {
  return WEEKDAYS[ymd(date).weekday];
}

export function year(date: string): number {
  return ymd(date).y;
}

/** "03:47" -> { time: "3:47", period: "am" } */
export function clock(hhmm: string): { time: string; period: "am" | "pm" } {
  const [h, m] = hhmm.split(":").map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return { time: `${h12}:${String(m).padStart(2, "0")}`, period: h < 12 ? "am" : "pm" };
}

/** Local date + time of an ISO timestamp in a zone, built from numeric parts only. */
export function zoned(iso: string, timeZone: string): { date: string; hhmm: string } {
  const parts: Record<string, string> = {};
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  for (const p of fmt.formatToParts(new Date(iso))) parts[p.type] = p.value;
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hhmm: `${parts.hour}:${parts.minute}` };
}

/** 22_320_000 -> { h: 6, m: 12 } */
export function duration(ms: number): { h: number; m: number } {
  const minutes = Math.round(ms / 60_000);
  return { h: Math.floor(minutes / 60), m: minutes % 60 };
}

/** "mcp__claude-in-chrome__computer" -> "computer (MCP)" */
export function toolName(name: string): string {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) return `${mcp[2].replace(/_/g, " ")} (MCP)`;
  return name;
}
