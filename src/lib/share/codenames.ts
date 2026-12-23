/** Playful, neutral words for default nicknames ("Project Mango"). */
export const CODENAMES = [
  "Mango", "Falcon", "Lantern", "Pebble", "Comet", "Otter", "Maple", "Harbor", "Juniper", "Kite",
  "Marble", "Nimbus", "Orchid", "Pepper", "Quartz", "Raven", "Saffron", "Tundra", "Velvet", "Walnut",
  "Acorn", "Bramble", "Cactus", "Dune", "Ember", "Fjord", "Glacier", "Hazel", "Indigo", "Jasper",
  "Koala", "Lotus", "Meadow", "Nectar", "Oasis", "Panda", "Quill", "Ripple", "Sparrow", "Tulip",
  "Umber", "Violet", "Willow", "Yarrow", "Zephyr", "Badger", "Cobalt", "Dahlia", "Echo", "Fennel",
  "Gecko", "Heron", "Iris", "Jackal", "Kelp", "Lynx", "Mesa", "Nova", "Opal", "Puffin",
  "Quokka", "Rocket", "Sequoia", "Thistle", "Owl", "Basil",
] as const;

/** FNV-1a: a small, stable hash so a project keeps its codename between visits. */
function hash(s: string): number {
  let h = 2166136261;
  for (const ch of s) {
    h ^= ch.codePointAt(0)!;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * A default nickname per project, unique within the montage. Projects are processed in sorted
 * order so the result doesn't depend on input order; a clash steps to the next free word, and past
 * the end of the list a number is added ("Project Mango 2").
 */
export function codenamesFor(projects: string[]): Map<string, string> {
  const n = CODENAMES.length;
  const used = new Set<string>();
  const out = new Map<string, string>();
  for (const p of [...new Set(projects)].sort()) {
    const start = hash(p.toLowerCase()) % n;
    for (let k = 0; ; k++) {
      const word = CODENAMES[(start + k) % n];
      const name = k < n ? `Project ${word}` : `Project ${word} ${Math.floor(k / n) + 1}`;
      if (!used.has(name)) {
        used.add(name);
        out.set(p, name);
        break;
      }
    }
  }
  return out;
}
