import { createHash } from 'node:crypto';

const hash = (text: string) => createHash('sha256').update(text).digest('hex');
type EnvBaseline = { version: 1; hash: string; entries: Record<string, string> };

// Profile writers produce one assignment per line. Leave other dotenv syntax
// untouched instead of reparsing or reserializing a user's environment file.
function assignments(text: string) {
  const entries = new Map<string, { line: string; index: number }>();
  const present = new Set<string>();
  const lines = text.split(/\r?\n/);
  let multilineQuote = '';
  for (const [index, line] of lines.entries()) {
    if (multilineQuote) {
      if (line.trimEnd().endsWith(multilineQuote)) multilineQuote = '';
      continue;
    }
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(line);
    if (!match) continue;
    const duplicate = present.has(match[1]);
    present.add(match[1]);
    const value = match[2].trimStart();
    const quote = /^["']/.exec(value)?.[0];
    if (quote && !/^(["']).*\1\s*(?:#.*)?$/.test(value)) {
      multilineQuote = quote;
      entries.delete(match[1]);
      continue;
    }
    if (duplicate) entries.delete(match[1]);
    else entries.set(match[1], { line, index });
  }
  return { entries, present, lines, incomplete: Boolean(multilineQuote) };
}

/** Keep only fingerprints in the sync manifest, never another copy of keys. */
export function projectBotEnvBaseline(text: string): EnvBaseline {
  return { version: 1, hash: hash(text), entries: Object.fromEntries([...assignments(text).entries].map(([key, { line }]) => [key, hash(line)])) };
}

/** Merge inherited defaults independently, so staging a BOT menu credential
 * does not freeze every other credential. Legacy manifests only have a whole
 * file hash: preserve their existing values and repair missing defaults only. */
export function mergeProjectBotEnv(previous: unknown, local: string | undefined, next: string, inheritsRuntime: boolean): string {
  if (local === undefined) return next;
  if (!inheritsRuntime) return local;
  const baseline = previous && typeof previous === 'object' ? previous as EnvBaseline : undefined;
  const previousHash = typeof previous === 'string' ? previous : baseline?.hash;
  if (hash(local) === previousHash) return next;
  const before = baseline?.version === 1 ? baseline.entries : undefined;
  const current = assignments(local), incoming = assignments(next);
  if (current.incomplete || incoming.incomplete) return local;
  const changes = new Map<number, string | undefined>();
  for (const [key, { line, index }] of current.entries) {
    if (before?.[key] === hash(line) && (!incoming.present.has(key) || incoming.entries.has(key))) changes.set(index, incoming.entries.get(key)?.line);
  }
  const additions: string[] = [];
  for (const [key, { line }] of incoming.entries) {
    // An explicit local removal after the new baseline is established wins.
    if (!current.present.has(key) && !Object.hasOwn(before || {}, key)) additions.push(line);
  }
  if (!changes.size && !additions.length) return local;
  const lines = current.lines.flatMap((line, index) => {
    if (!changes.has(index)) return [line];
    const replacement = changes.get(index);
    return replacement === undefined ? [] : [replacement];
  });
  while (lines.at(-1) === '') lines.pop();
  return [...lines, ...additions].join('\n') + '\n';
}
