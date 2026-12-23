import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { WithLaunchToken } from "@/components/security/WithLaunchToken";
import { Montage } from "@/components/montage/Montage";
import { errorCopy } from "./error-copy";
import { loadStats } from "./load-stats";
import { loadStoryCards } from "./load-story";
import { longSampleStats, longSampleStoryCards } from "./sample-long";
import { sampleStats, sampleStoryCards } from "./sample-stats";
import { toStoryCards } from "@/components/montage/story";
import { EMPTY_NAME_MAP, nameMapFor } from "@/lib/projects/catalog";
import { loadCatalog, loadEdits } from "@/lib/projects/files";

export const metadata: Metadata = {
  title: "Your year in builds, on Cahoots",
};

export default function MontagePage({ searchParams }: PageProps<"/montage">) {
  return (
    <Suspense fallback={<main className="min-h-dvh bg-[#e9e4da]" />}>
      <MontageLoader searchParams={searchParams} />
    </Suspense>
  );
}

async function MontageLoader({ searchParams }: Pick<PageProps<"/montage">, "searchParams">) {
  const { sample } = await searchParams;
  if (sample === "1") {
    return <Montage stats={sampleStats} story={toStoryCards(sampleStoryCards, sampleStats.timeZone)} names={EMPTY_NAME_MAP} sample />;
  }
  if (sample === "long") {
    // Worst-case names and AI copy, for the overflow audit.
    return <Montage stats={longSampleStats} story={toStoryCards(longSampleStoryCards, longSampleStats.timeZone)} names={EMPTY_NAME_MAP} sample />;
  }

  const result = await loadStats();
  if (result.ok) {
    // Folder-free: only names go to the page, never the catalog's paths.
    const names = nameMapFor(await loadCatalog(), await loadEdits());
    const story = await loadStoryCards(result.stats.timeZone, names);
    return (
      <WithLaunchToken>
        <Montage stats={result.stats} story={story} names={names} sample={false} />
      </WithLaunchToken>
    );
  }

  const copy = errorCopy(result);
  return (
    <main className="flex min-h-dvh flex-1 items-center bg-[#e9e4da] text-[#1a1714]">
      <div className="mx-auto w-full max-w-[1200px] px-6 py-16 md:px-12">
        <Link href="/" className="font-display text-3xl font-black text-[#1a1714]">
          Cahoots
        </Link>
        <h1 className="mt-10 max-w-[16ch] font-display text-[clamp(3rem,8vw,6.5rem)] font-black leading-[0.88]">
          {copy.heading}
        </h1>
        <p className="mt-8 max-w-[56ch] text-lg leading-relaxed text-[#5b544c]">{copy.body}</p>
        <Link
          href="/setup"
          className="mt-8 inline-block rounded-sm bg-[#1a1714] px-7 py-4 font-display text-2xl font-extrabold text-[#f1ebdf] transition-transform hover:-translate-y-0.5 focus-visible:outline-[#1a1714]"
        >
          Set up Cahoots
        </Link>
        {copy.command && (
          <pre className="mt-6 max-w-full overflow-x-auto rounded-sm border-l-4 border-[#b5381c] bg-[#1a1714] px-5 py-4 text-base text-[#f1ebdf]">
            <code>{copy.command}</code>
          </pre>
        )}
        <p className="mt-8 text-lg text-[#5b544c]">
          Want to see the cards first?{" "}
          <Link href="/montage?sample=1" className="font-semibold text-[#b5381c] underline underline-offset-4">
            Open the sample cards
          </Link>
          .
        </p>
      </div>
    </main>
  );
}
