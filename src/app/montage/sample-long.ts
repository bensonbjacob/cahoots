import type { StoredCard } from "@/components/montage/story";
import type { Stats } from "@/lib/stats";
import { sampleStats } from "./sample-stats";

/**
 * Worst-case sample for the overflow audit (`/montage?sample=long`): the longest names and the
 * longest AI copy the card writer can produce. Invented content only, no real data or people.
 */
const LONG_PROJECT = "CopperlineWithAVeryLongProjectName";

export const longSampleStats: Stats = {
  ...sampleStats,
  projects: [{ ...sampleStats.projects[0], project: LONG_PROJECT }, ...sampleStats.projects.slice(1)],
  topTools: [{ name: "mcp__claude-in-chrome__browser_batch", count: 24_816 }, ...sampleStats.topTools],
  latestNight: { ...sampleStats.latestNight!, project: LONG_PROJECT },
  longestSession: { ...sampleStats.longestSession!, project: LONG_PROJECT },
};

/** 70 words (the body cap), averaging over seven letters a word. */
const LONG_BODY =
  "Remarkably, you spent three consecutive weekends untangling authentication middleware, Supabase configuration, webhook verification and asynchronous synchronization between the subscription infrastructure and the reconciliation dashboard. Every deployment reintroduced intermittent authorization failures, misconfigured environment variables and duplicated notifications. Eventually, comprehensive instrumentation exposed overlapping transactional boundaries inside the orchestration layer, so you restructured initialization, consolidated idempotency safeguards, rewrote integration documentation and celebrated deterministic, reproducible, production-ready behaviour across every environment, simultaneously, without regressions, finally.";

/** Eight words each: the most the card writer is asked for. */
const LONG_TITLES: Record<string, string> = {
  biggest_launch: "Subscription infrastructure reached production after countless deployment rehearsals",
  hardest_bug: "Intermittent authorization failures haunted every asynchronous synchronization attempt",
  late_night_fix: "Midnight instrumentation uncovered overlapping transactional boundaries inside orchestration",
  change_of_plan: "Abandoning handwritten reconciliation scripts for declarative configuration everywhere",
  proudest_moment: "Customers discovered your reconciliation dashboard before any announcement",
};

const citations: StoredCard["citations"] = [
  { chunkId: "l1", sourceKind: "session", externalId: "long-a", project: LONG_PROJECT, occurredAt: "2026-09-14T14:02:00Z" },
  { chunkId: "l2", sourceKind: "session", externalId: "long-b", project: LONG_PROJECT, occurredAt: "2026-09-30T21:40:00Z" },
  { chunkId: "l3", sourceKind: "session", externalId: "long-c", project: "Copperline", occurredAt: "2026-10-03T05:10:00Z" },
  { chunkId: "l4", sourceKind: "commit", externalId: "long-d", project: "Copperline", occurredAt: "2026-10-04T07:47:00Z" },
];

export const longSampleStoryCards: StoredCard[] = Object.entries(LONG_TITLES).map(([kind, title]) => ({
  kind,
  title,
  body: LONG_BODY,
  citations,
}));
