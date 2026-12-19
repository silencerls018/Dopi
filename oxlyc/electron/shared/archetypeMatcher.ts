function normalizeIdentifier(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  return (raw.startsWith("models/") ? raw.slice(7) : raw).toLowerCase();
}

function lastSegment(identifier: string): string {
  return identifier.slice(identifier.lastIndexOf("/") + 1);
}

/** Index a fixed catalog once. Full keys and aliases outrank suffix matches across all entries.
 *  For equally close matches preserve catalog order, including when key and alias disagree. */
export function createArchetypeMatcher<T extends { identifierPatterns: readonly string[] }>(entries: readonly T[]) {
  const exact = new Map<string, number>();
  const suffix = new Map<string, number>();
  entries.forEach((entry, index) => {
    for (const pattern of entry.identifierPatterns) {
      const id = normalizeIdentifier(pattern);
      if (!id) continue;
      const short = lastSegment(id);
      if (!exact.has(id)) exact.set(id, index);
      if (!suffix.has(short)) suffix.set(short, index);
    }
  });

  return (modelKey?: string | null, modelAlias?: string | null): T | null => {
    const key = normalizeIdentifier(modelKey);
    const alias = normalizeIdentifier(modelAlias);
    const full = Math.min(exact.get(key) ?? Infinity, exact.get(alias) ?? Infinity);
    if (full !== Infinity) return entries[full];
    const first = key ? suffix.get(lastSegment(key)) : undefined;
    const second = alias ? suffix.get(lastSegment(alias)) : undefined;
    const match = Math.min(first ?? Infinity, second ?? Infinity);
    return match === Infinity ? null : entries[match];
  };
}
