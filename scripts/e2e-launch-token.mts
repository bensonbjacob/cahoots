// Launch token end to end: the pages' own API fetches carry x-cahoots-token and succeed, and a bare
// request to the same routes gets 403. Read-only: it only loads pages and sends GETs.
//   pnpm build && pnpm start -p 3917   (in another terminal)
//   pnpm tsx scripts/e2e-launch-token.mts http://127.0.0.1:3917
import { chromium } from "playwright";

const base = process.argv[2] ?? "http://127.0.0.1:3917";
const HEADER = "x-cahoots-token";
const failures: string[] = [];
const fail = (msg: string) => failures.push(msg);

const browser = await chromium.launch();
try {
  for (const page of ["/", "/setup"]) {
    const p = await browser.newPage();
    const calls: { path: string; status: number; token: boolean }[] = [];
    p.on("response", async (r) => {
      const url = new URL(r.url());
      if (!url.pathname.startsWith("/api/")) return;
      const headers = await r.request().allHeaders();
      calls.push({ path: url.pathname, status: r.status(), token: Boolean(headers[HEADER]) });
    });
    await p.goto(base + page, { waitUntil: "networkidle" });
    await p.waitForTimeout(1000);
    if (calls.length === 0) fail(`${page}: made no API calls`);
    for (const c of calls) {
      if (!c.token) fail(`${page}: ${c.path} sent no ${HEADER}`);
      if (c.status !== 200) fail(`${page}: ${c.path} answered ${c.status}`);
    }
    console.log(page, calls.map((c) => `${c.path} ${c.status}${c.token ? " token" : ""}`).join(", "));
    await p.close();
  }
} finally {
  await browser.close();
}

for (const route of ["/api/setup/status", "/api/setup/run", "/api/projects", "/api/setup/terms"]) {
  const status = (await fetch(base + route, { headers: { "x-cahoots": "1" } })).status;
  console.log(`bare GET ${route} ${status}`);
  if (status !== 403) fail(`bare GET ${route} answered ${status}, expected 403`);
}

if (failures.length) {
  console.error(`\n${failures.length} failure(s):\n- ${failures.join("\n- ")}`);
  process.exit(1);
}
console.log("\nok");
