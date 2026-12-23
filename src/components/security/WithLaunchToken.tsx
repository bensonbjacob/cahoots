import type { ReactNode } from "react";
import { connection } from "next/server";
import { getLaunchToken } from "@/lib/security/launch-token";
import { LaunchTokenProvider } from "./LaunchTokenProvider";

/** Render per request, so a production build can't bake an old process's token into the page. */
export async function WithLaunchToken({ children }: { children: ReactNode }) {
  await connection();
  return <LaunchTokenProvider token={getLaunchToken()}>{children}</LaunchTokenProvider>;
}
