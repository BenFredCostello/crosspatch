/**
 * Builds the word check. `base` is a plain list, one lower-case word per line. It stays
 * as one string and is searched directly, which is instant and light on phone memory.
 */
export function makeChecker(base: string, extra: string): (word: string) => boolean {
  const list = `\n${base.replace(/\r/g, '')}\n`;
  const extras = new Set(
    extra.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter((l) => l && !l.startsWith('#')),
  );
  return (word) => {
    const w = word.toLowerCase();
    return /^[a-z]{2,15}$/.test(w) && (extras.has(w) || list.includes(`\n${w}\n`));
  };
}
