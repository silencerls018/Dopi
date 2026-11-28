export const CTHINK_NAME = 'C-Think AI'

/** Brand only display strings; model keys, file paths and the native API contract remain untouched. */
export function cthinkText(value: unknown): string {
  return String(value ?? '').replace(/simpai(?:[ _-]+(?:studio|local))?/gi, CTHINK_NAME)
}
