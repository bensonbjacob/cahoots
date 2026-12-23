"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { SetupStatus } from "@/lib/setup/contract";
import { launchHeaders } from "@/lib/security/launch-token-client";

/** The home page's primary button; render it inside WithLaunchToken, the status route needs the token. Opens the cards until the status check says setup is not complete. */
export function PrimaryLink({ className }: { className: string }) {
  const [needsSetup, setNeedsSetup] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/setup/status", { headers: launchHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { data?: SetupStatus } | null) => {
        if (live && j?.data && !j.data.complete) setNeedsSetup(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);

  return needsSetup ? (
    <Link href="/setup" className={className}>
      Set up Cahoots
    </Link>
  ) : (
    <Link href="/montage" className={className}>
      Open your cards
    </Link>
  );
}
