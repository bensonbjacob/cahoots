import type { StoredCard } from "@/components/montage/story";
import type { Stats } from "@/lib/stats";

/** Invented numbers and project names, for screenshots and demos. No real data. */
export const sampleStats: Stats = {
  timeZone: "America/New_York",
  totals: {
    projects: 9,
    sessions: 612,
    messages: 148_903,
    prompts: 9_284,
    commits: 1_437,
    activeDays: 211,
    automatedSessions: 0,
  },
  projects: [
    { project: "Lighthouse", sessions: 164, prompts: 2_610, messages: 41_220, commits: 402 },
    { project: "Copperline", sessions: 121, prompts: 1_874, messages: 30_115, commits: 318 },
    { project: "Fieldnote", sessions: 97, prompts: 1_402, messages: 22_960, commits: 241 },
    { project: "Tidewater", sessions: 81, prompts: 1_166, messages: 18_407, commits: 187 },
    { project: "Kestrel", sessions: 58, prompts: 903, messages: 13_388, commits: 129 },
    { project: "Switchyard", sessions: 41, prompts: 611, messages: 9_870, commits: 84 },
    { project: "Paper Moon", sessions: 27, prompts: 377, messages: 6_021, commits: 46 },
    { project: "Ironbark", sessions: 15, prompts: 228, messages: 4_112, commits: 22 },
    { project: "Saltbox", sessions: 8, prompts: 113, messages: 2_810, commits: 8 },
  ],
  busiestDay: { date: "2026-09-18", messages: 3_912, commits: 61, total: 3_973 },
  latestNight: {
    date: "2026-10-04",
    localTime: "03:47",
    timestamp: "2026-10-04T07:47:12.000Z",
    project: "Copperline",
    source: "commit",
  },
  longestSession: {
    sessionId: "sample-session",
    project: "Lighthouse",
    start: "2026-09-08T01:14:00.000Z",
    end: "2026-09-08T09:31:00.000Z",
    wallMs: 29_820_000,
    activeMs: 22_320_000,
  },
  topTools: [
    { name: "Bash", count: 21_408 },
    { name: "Read", count: 17_932 },
    { name: "Edit", count: 12_655 },
    { name: "Grep", count: 6_120 },
    { name: "Write", count: 3_877 },
    { name: "mcp__claude-in-chrome__computer", count: 1_204 },
    { name: "Agent", count: 966 },
  ],
  longestStreak: { days: 23, start: "2026-09-12", end: "2026-10-04" },
  range: { start: "2026-01-05", end: "2026-10-21" },
};

/** Invented AI cards for the sample montage. Same shape as rows in the `cards` table. */
export const sampleStoryCards: StoredCard[] = [
  {
    kind: "biggest_launch",
    title: "Copperline opens for business",
    body: "You launched an online store for small coffee roasters, with checkout, instant receipts and order tracking in one place. Customers can now buy a bag of beans in under a minute, and the first orders arrived the morning it opened.",
    citations: [
      { chunkId: "s1", sourceKind: "session", externalId: "sample-a", project: "Copperline", occurredAt: "2026-09-27T14:02:00Z" },
      { chunkId: "s2", sourceKind: "session", externalId: "sample-b", project: "Copperline", occurredAt: "2026-10-03T21:40:00Z" },
      { chunkId: "s3", sourceKind: "session", externalId: "sample-c", project: "Copperline", occurredAt: "2026-10-04T05:10:00Z" },
      { chunkId: "s4", sourceKind: "commit", externalId: "sample-d", project: "Copperline", occurredAt: "2026-10-04T07:47:00Z" },
    ],
  },
  {
    kind: "hardest_bug",
    title: "One note, saved once",
    body: "On slow connections, Lighthouse could save the same note twice. You traced it to two open tabs that each believed they were in charge of saving. Now one tab leads and the rest follow, so every note is saved exactly once, on any network.",
    citations: [
      { chunkId: "h1", sourceKind: "session", externalId: "sample-e", project: "Lighthouse", occurredAt: "2026-09-08T02:00:00Z" },
      { chunkId: "h2", sourceKind: "session", externalId: "sample-f", project: "Lighthouse", occurredAt: "2026-09-10T17:30:00Z" },
      { chunkId: "h3", sourceKind: "commit", externalId: "sample-g", project: "Lighthouse", occurredAt: "2026-09-11T00:15:00Z" },
      { chunkId: "h4", sourceKind: "commit", externalId: "sample-h", project: "Lighthouse", occurredAt: "2026-09-11T01:05:00Z" },
    ],
  },
];
