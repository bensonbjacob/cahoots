import { userCommand } from "@/lib/runtime";
import { type LoadResult, PRIVATE_TERMS_PATH, STATS_PATH } from "./load-stats";

export interface ErrorCopy {
  heading: string;
  body: string;
  /** Shell command that fixes it, if there is one. */
  command: string | null;
}

export function errorCopy(result: Extract<LoadResult, { ok: false }>): ErrorCopy {
  switch (result.reason) {
    case "missing":
      return {
        heading: "No stats on this machine yet.",
        body: `The cards are built from ${STATS_PATH}. Set Cahoots up here in the browser, or run this and reload the page:`,
        command: userCommand("stats"),
      };
    case "invalid":
      return {
        heading: "The stats file couldn't be read.",
        body: `${STATS_PATH} isn't valid stats output${result.detail ? ` (${result.detail})` : ""}. Generate it again, then reload:`,
        command: userCommand("stats"),
      };
    case "private-terms":
      return {
        heading: "Your private terms file couldn't be used.",
        body: `Nothing was shown, so a name it should hide can't slip through. ${PRIVATE_TERMS_PATH} needs to be a readable text file with one term per line, each with two or more letters or digits. Fix it or create it, then reload the page. To run without private terms, choose \"I have nothing to add\" on the setup screen.`,
        command: null,
      };
  }
}
