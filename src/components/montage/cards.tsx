import type { CSSProperties, ReactNode } from "react";
import { sessionsArePartial, type Stats } from "@/lib/stats";
import { CardArt } from "./art";
import { FitBlock } from "./FitBlock";
import { FitText } from "./FitText";
import { clock, monthDay, num, plural, toolName, weekday, year, zoned } from "./format";
import { assignPalettes, paletteFor, type PaletteKey } from "./palette";
import { STORY_KINDS, type StoryCard } from "./story";

export interface CardSpec {
  id: string;
  /** Short name for the card index and the saved file. */
  title: string;
  palette: PaletteKey;
  body: ReactNode;
  /** AI story copy as plain text, for the montage's "Read as text" view: long stories shrink on the card. */
  text?: { title: string; body: string; source: string | null };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** How many projects the Top projects card lists. */
export const TOP_PROJECTS = 5;

/** Fewer days get bigger dots, so the block fills the card without reaching the number above it. */
export const dotColumns = (dots: number) => (dots <= 24 ? 6 : dots <= 42 ? 8 : dots <= 70 ? 10 : 12);

/** Headline size in card units (1u = 1% of the card width). */
const size = (u: number) => ({ "--size": `calc(var(--u) * ${u})` }) as CSSProperties;

/** The card's one heading, so screen-reader users can jump card to card with the same keystroke. */
function Kicker({ children }: { children: ReactNode }) {
  return <h2 className="kicker">{children}</h2>;
}

function card(id: string, title: string, className: string, body: ReactNode): CardSpec {
  return { id, title, palette: paletteFor(id), body: <div className={`c ${className}`}>{body}</div> };
}

/** Every card the stats can support, in story order. Cards with no data are left out. */
export function buildCards(stats: Stats, story: StoryCard[] = []): CardSpec[] {
  const t = stats.totals;
  // A year without git (or with commits elsewhere) leaves commits out rather than showing zeros.
  const git = t.commits > 0;
  const label = yearLabel(stats);
  const period = periodLabel(stats);
  const span = spanWord(stats);
  // Old transcripts get deleted; a short session history isn't set beside a long commit history.
  const partial = sessionsArePartial(stats);
  const cards: CardSpec[] = [];

  cards.push(
    card(
      "intro",
      `Your ${span} in builds`,
      "c-intro",
      <>
        <Kicker>{period ? `Cahoots · ${period}` : "Cahoots"}</Kicker>
        <CardArt id="intro" />
        <p className="big big-wrap" style={size(21)}>
          Your {span} in builds
        </p>
        <p className="sub">
          <b className="accent">{plural(t.projects, "project")}.</b>{" "}
          {partial ? plural(t.commits, "commit") : `${plural(t.sessions, "session")}${git ? ` and ${plural(t.commits, "commit")}` : ""}`}
          , counted on this computer.
        </p>
      </>,
    ),
  );

  cards.push(
    card(
      "totals",
      "The tally",
      "c-totals",
      <>
        <Kicker>The tally</Kicker>
        <div className="receipt">
          <p className="receipt-hd">{label ? `CAHOOTS · ${label} · THIS COMPUTER` : "CAHOOTS · THIS COMPUTER"}</p>
          <dl>
            {(
              [
                [t.projects, "Projects"],
                [t.sessions, "Sessions"],
                [t.prompts, "Prompts typed"],
                [t.commits, "Commits"],
                [t.activeDays, "Days at it"],
              ] as const
            )
              // Session numbers that cover only part of the period give way to the project count.
              .filter(([, name]) => (partial ? name !== "Sessions" && name !== "Prompts typed" : name !== "Projects"))
              .filter(([, name]) => git || name !== "Commits")
              .map(([value, name]) => (
              <div key={name} className="receipt-row">
                <dt>{name}</dt>
                <dd>{num(value)}</dd>
              </div>
            ))}
          </dl>
          <p className="receipt-ft">THANK YOU FOR BUILDING</p>
        </div>
      </>,
    ),
  );

  const top = stats.projects.slice(0, TOP_PROJECTS);
  if (top.length > 0) {
    // Commits when there are any: they order the list, and they go back as far as the repos do,
    // while sessions only reach as far as the transcripts still on disk.
    const byCommits = top.some((p) => p.commits > 0);
    const measure = (p: (typeof top)[number]) => (byCommits ? p.commits : p.sessions);
    const max = Math.max(...top.map(measure), 1);
    const lead = top[0];
    cards.push(
      card(
        "projects",
        "Top projects",
        "c-projects",
        <>
          <Kicker>Top projects</Kicker>
          <p className="big" style={size(16)}>
            <FitText>{lead.project}</FitText>
          </p>
          <p className="ital">
            {byCommits
              ? `${plural(lead.commits, "commit")}${partial ? "" : `, ${plural(lead.sessions, "session")}`}`
              : plural(lead.sessions, "session")}
          </p>
          <ul className="bars">
            {top.map((p) => (
              <li key={p.project} className="bar">
                <span>{p.project}</span>
                <span>{num(measure(p))}</span>
                <i style={{ width: `${(measure(p) / max) * 100}%` }} />
              </li>
            ))}
          </ul>
        </>,
      ),
    );
  }

  if (stats.busiestDay) {
    const d = stats.busiestDay;
    cards.push(
      card(
        "busiest-day",
        "Busiest day",
        "c-hero",
        <>
          <Kicker>Your busiest day</Kicker>
          <CardArt id="busiest-day" />
          <p className="big" style={size(32)}>
            <FitText>{monthDay(d.date)}</FitText>
          </p>
          <p className="ital">a {weekday(d.date)}</p>
          <p className="sub">
            {plural(d.messages, "message")} back and forth{d.commits > 0 && ` and ${plural(d.commits, "commit")}`}, all in one
            day.
          </p>
        </>,
      ),
    );
  }

  if (stats.latestNight) {
    const n = stats.latestNight;
    const c = clock(n.localTime);
    cards.push(
      card(
        "latest-night",
        "Latest night",
        "c-hero",
        <>
          <Kicker>Latest night</Kicker>
          <CardArt id="latest-night" />
          <p className="big" style={size(28)}>
            <FitText>{c.time}</FitText>
          </p>
          <p className="ital">{c.period === "am" ? "in the morning" : "at night"}</p>
          <p className="sub">
            {n.source === "commit" ? `A commit to ${n.project}` : `Still working on ${n.project}`} on {weekday(n.date)},{" "}
            {monthDay(n.date)}.
          </p>
        </>,
      ),
    );
  }

  if (stats.longestSession) {
    const s = stats.longestSession;
    const start = zoned(s.start, stats.timeZone);
    const startClock = clock(start.hhmm);
    const days = Math.round(s.wallMs / DAY);
    const mins = Math.round(s.activeMs / 60_000);
    const amount = mins >= 60 ? plural(Math.round(mins / 60), "hr") : `${mins} min`;
    cards.push(
      card(
        "longest-session",
        "Longest session",
        "c-hero",
        <>
          <Kicker>Longest session</Kicker>
          <CardArt id="longest-session" />
          <p className="big" style={size(30)}>
            <FitText>{amount}</FitText>
          </p>
          <p className="ital">{days >= 1 ? `of real work, over ${plural(days, "day")}` : "of real work in one sitting"}</p>
          <p className="sub">
            One session in {s.project}, started {weekday(start.date)}, {monthDay(start.date)} at {startClock.time}{" "}
            {startClock.period}. Breaks over 30 minutes don&rsquo;t count.
          </p>
        </>,
      ),
    );
  }

  const tools = stats.topTools.slice(0, 6);
  if (tools.length > 0) {
    // The lead tool has its own headline, so the bars compare the rest with each other.
    const max = Math.max(...tools.slice(1).map((x) => x.count), 1);
    const lead = tools[0];
    cards.push(
      card(
        "tools",
        "Top tools",
        "c-projects",
        <>
          <Kicker>Top tools</Kicker>
          <CardArt id="tools" />
          <p className="big" style={size(16)}>
            <FitText>{toolName(lead.name)}</FitText>
          </p>
          <p className="ital">{plural(lead.count, "call")}</p>
          <ul className="bars">
            {tools.slice(1).map((tool) => (
              <li key={tool.name} className="bar">
                <span>{toolName(tool.name)}</span>
                <span>{num(tool.count)}</span>
                <i style={{ width: `${(tool.count / max) * 100}%` }} />
              </li>
            ))}
          </ul>
        </>,
      ),
    );
  }

  if (stats.longestStreak) {
    const s = stats.longestStreak;
    const dots = Math.min(s.days, 100);
    cards.push(
      card(
        "streak",
        "Streak",
        "c-hero",
        <>
          <Kicker>Streak</Kicker>
          <p className="big" style={size(56)}>
            <FitText>{num(s.days)}</FitText>
          </p>
          <p className="ital">{s.days === 1 ? "day" : "days in a row"}</p>
          <div className="dots" style={{ gridTemplateColumns: `repeat(${dotColumns(dots)}, 1fr)` }} aria-hidden>
            {Array.from({ length: dots }, (_, i) => (
              <span key={i} className="dot" />
            ))}
          </div>
          <p className="sub">
            {s.start === s.end ? monthDay(s.start) : `${monthDay(s.start)} to ${monthDay(s.end)}`}, without missing a
            day.
          </p>
        </>,
      ),
    );
  }

  cards.push(
    card(
      "outro",
      `That's the ${span}`,
      "c-outro",
      <>
        <Kicker>That&rsquo;s the {span}</Kicker>
        <span className="stamp">Delivered</span>
        <CardArt id="outro" />
        <p className="big big-wrap" style={size(20)}>
          That&rsquo;s the {span}.
        </p>
        <p className="sub">
          {git
            ? `${plural(t.projects, "project")}, ${plural(t.commits, "commit")} and ${plural(t.activeDays, "day")}`
            : `${plural(t.projects, "project")} and ${plural(t.activeDays, "day")}`}{" "}
          of building.
          The next one is yours to ship.
        </p>
      </>,
    ),
  );

  const all = insertStories(cards, story);
  // Palettes are set once the order is final, so adjacent unknown story kinds can alternate.
  const palettes = assignPalettes(all.map((c) => c.id));
  return all.map((c, i) => ({ ...c, palette: palettes[i] }));
}

/** A year label for the card footer: "2026", or "2025–26" when the history spans a new year. */
export function yearLabel(stats: Stats): string | null {
  if (stats.range) {
    const a = year(stats.range.start);
    const b = year(stats.range.end);
    return a === b ? String(a) : `${a}–${String(b).slice(-2)}`;
  }
  const date = stats.longestStreak?.end ?? stats.busiestDay?.date ?? stats.latestNight?.date;
  return date ? String(year(date)) : null;
}

/** What the montage calls its span: "month" when the dated history covers 45 days or fewer, else "year". */
export function spanWord(stats: Stats): "month" | "year" {
  const r = stats.range;
  if (!r) return "year";
  const days = (Date.parse(`${r.end}T00:00:00Z`) - Date.parse(`${r.start}T00:00:00Z`)) / DAY;
  return days <= 45 ? "month" : "year";
}

/** The time the montage covers:"Aug 18 – Oct 21, 2026", "Nov 3, 2025 – Feb 1, 2026" or one day. */
export function periodLabel(stats: Stats): string | null {
  const r = stats.range;
  if (!r) return yearLabel(stats);
  const [a, b] = [year(r.start), year(r.end)];
  if (r.start === r.end) return `${monthDay(r.start)}, ${a}`;
  if (a === b) return `${monthDay(r.start)} – ${monthDay(r.end)}, ${b}`;
  return `${monthDay(r.start)}, ${a} – ${monthDay(r.end)}, ${b}`;
}

/** Which numbers card each AI story follows. Kinds not listed go just before the outro. */
const STORY_AFTER: Record<string, string> = {
  biggest_launch: "projects",
  hardest_bug: "longest-session",
};

function storyCard(s: StoryCard): CardSpec {
  const heading = STORY_KINDS[s.kind] ?? "From your year";
  const id = `story-${s.kind}`;
  return {
    id,
    title: heading,
    palette: paletteFor(id),
    text: { title: s.title, body: s.body, source: s.source },
    // AI copy varies in length, so this layout shrinks its text until it clears the footer.
    body: (
      <FitBlock className="c c-story">
        <Kicker>{heading}</Kicker>
        <CardArt id={id} />
        <p className="story-title">{s.title}</p>
        <p className="story-body">{s.body}</p>
        {s.source && <p className="story-source">{s.source}</p>}
      </FitBlock>
    ),
  };
}

function insertStories(cards: CardSpec[], story: StoryCard[]): CardSpec[] {
  const out = [...cards];
  for (const s of story) {
    const anchor = out.findIndex((c) => c.id === STORY_AFTER[s.kind]);
    const at = anchor !== -1 ? anchor + 1 : Math.max(out.length - 1, 0);
    out.splice(at, 0, storyCard(s));
  }
  return out;
}
