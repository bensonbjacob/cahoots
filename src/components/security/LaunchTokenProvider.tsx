"use client";

import type { ReactNode } from "react";
import { setLaunchToken } from "@/lib/security/launch-token-client";

// Set during render, not in an effect: children's first effects (initial fetches) run before the parent's.
export function LaunchTokenProvider({ token, children }: { token: string; children: ReactNode }) {
  setLaunchToken(token);
  return <>{children}</>;
}
