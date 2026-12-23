import type { Metadata } from "next";
import { Suspense } from "react";
import { WithLaunchToken } from "@/components/security/WithLaunchToken";
import { SetupFlow } from "@/components/setup/SetupFlow";

export const metadata: Metadata = {
  title: "Set up Cahoots",
};

export default function SetupPage() {
  return (
    <Suspense>
      <WithLaunchToken>
        <SetupFlow />
      </WithLaunchToken>
    </Suspense>
  );
}
