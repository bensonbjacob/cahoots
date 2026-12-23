const URLS = /url\(\s*(["']?)([^"')]+)\1\s*\)/g;

// Every card of an export needs the same few files.
const files = new Map<string, Promise<string>>();

async function toDataUrl(url: string): Promise<string> {
  const res = await fetch(url);
  // Stop rather than save a card in the wrong font: the text overlaps when that happens.
  if (!res.ok) throw new Error("A font for the cards couldn't be loaded. Reload the page and try again.");
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function dataUrl(url: string): Promise<string> {
  let file = files.get(url);
  if (!file) {
    file = toDataUrl(url);
    files.set(url, file);
    file.catch(() => files.delete(url));
  }
  return file;
}

/** The page's @font-face rules, their files as full addresses. */
export function fontFaceRules(doc: Document = document): string[] {
  const out: string[] = [];
  const visit = (rules: CSSRuleList, base: string) => {
    for (const rule of Array.from(rules)) {
      if (rule.cssText.startsWith("@font-face")) {
        out.push(rule.cssText.replace(URLS, (_, _quote, url: string) => `url("${new URL(url, base).href}")`));
      } else if ("cssRules" in rule) visit((rule as CSSGroupingRule).cssRules, base);
    }
  };
  for (const sheet of Array.from(doc.styleSheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // another site's stylesheet, e.g. from a browser extension
    }
    visit(rules, sheet.href ?? doc.baseURI);
  }
  return out;
}

/**
 * The page's fonts with their files inside, for modern-screenshot. Left to itself it looks for them
 * relative to the page, but a built stylesheet names them relative to itself (`../media/x.woff2`), so
 * saved cards came out in fallback fonts with overlapping text. Dev mode never showed it.
 */
export async function embeddedFontCss(doc: Document = document, load: (url: string) => Promise<string> = dataUrl): Promise<string> {
  const rules = fontFaceRules(doc).map(async (rule) => {
    const urls = [...rule.matchAll(URLS)].map((m) => m[2]).filter((u) => !u.startsWith("data:"));
    const loaded = new Map(await Promise.all(urls.map(async (u) => [u, await load(u)] as const)));
    return rule.replace(URLS, (whole, _quote, url: string) => (loaded.has(url) ? `url("${loaded.get(url)}")` : whole));
  });
  return (await Promise.all(rules)).join("\n");
}
