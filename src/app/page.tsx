import Link from "next/link";
import { Suspense } from "react";
import { WithLaunchToken } from "@/components/security/WithLaunchToken";
import { PrimaryLink } from "@/components/setup/PrimaryLink";

const PRIMARY =
  "rounded-sm bg-signal px-7 py-4 font-display text-2xl font-extrabold text-ink transition-transform hover:-translate-y-0.5 focus-visible:outline-signal";
const COLORS = ["bg-signal", "bg-container", "bg-oxide", "bg-sea", "bg-paper", "bg-ink"];

export default function Home() {
  return (
    <main className="ribs flex min-h-dvh flex-1 flex-col">
      <div className="mx-auto grid w-full max-w-[1360px] flex-1 items-center gap-16 px-6 py-16 md:px-12 lg:grid-cols-[1.1fr_1fr]">
        <section>
          <p className="font-display text-2xl font-bold text-signal">Cahoots</p>
          <h1 className="mt-6 font-display text-[clamp(3.5rem,8vw,7.5rem)] font-black leading-[0.85] tracking-tight">
            Your year in builds, as a stack of cards.
          </h1>
          <p className="mt-8 max-w-[34rem] text-lg leading-relaxed text-paper/75">
            Cahoots reads your Claude Code sessions and git history on this machine and turns them
            into short story cards: what you worked on, your busiest day, your latest night. Save any
            card as an image to share it.
          </p>
          <div className="mt-10 flex flex-wrap gap-4">
            {/* Only this button renders per request (it needs the launch token); the rest of the page stays static. */}
            <Suspense
              fallback={
                <Link href="/montage" className={PRIMARY}>
                  Open your cards
                </Link>
              }
            >
              <WithLaunchToken>
                <PrimaryLink className={PRIMARY} />
              </WithLaunchToken>
            </Suspense>
            <Link
              href="/montage?sample=1"
              className="rounded-sm border-2 border-paper/40 px-7 py-4 font-display text-2xl font-bold text-paper transition-colors hover:border-paper"
            >
              See sample cards
            </Link>
          </div>
        </section>
        <div aria-hidden className="relative mx-auto h-[min(70vh,620px)] w-full max-w-[520px]">
          {COLORS.map((c, i) => (
            <div
              key={c}
              className={`ribs absolute aspect-[9/16] h-[78%] rounded-md shadow-[0_30px_60px_-20px_rgb(0_0_0/0.6)] ${c}`}
              style={{
                left: `${8 + i * 9}%`,
                top: `${4 + (i % 2) * 6 + i * 2}%`,
                rotate: `${-12 + i * 5}deg`,
              }}
            />
          ))}
        </div>
      </div>
      <footer className="mx-auto w-full max-w-[1360px] px-6 pb-8 text-sm text-paper/55 md:px-12">
        Everything is computed locally. Raw transcripts never leave this computer.
      </footer>
    </main>
  );
}
