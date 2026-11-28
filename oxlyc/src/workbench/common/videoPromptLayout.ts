/** Normalize pasted line endings without rewriting user-defined headings or section order. */
export function normalizeVideoPromptLayout(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim()
}
