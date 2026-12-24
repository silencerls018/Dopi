// A compact summary for the last edit. Trim only shared margins so dispersed
// changes remain visible together, without splitting a word or an emoji.
export function revisionDifference(before: string, after: string, range?: { start: number; end: number }) {
  if (range && range.end - range.start <= 24) {
    // A word boundary can straddle a selected Chinese phrase. Show exactly the
    // selected span and its replacement, using textarea offsets for CRLF text.
    const original = before.replace(/\r\n?/g, '\n')
    const current = after.replace(/\r\n?/g, '\n')
    const removed = original.slice(range.start, range.end)
    const inserted = current.slice(range.start, range.end + current.length - original.length)
    if (!removed.includes('\n') && !inserted.includes('\n') && removed.trim() && (!inserted || inserted.trim())) {
      return { removed, inserted }
    }
  }
  const words = new Intl.Segmenter('zh', { granularity: 'word' })
  const original = Array.from(words.segment(before), part => part.segment)
  const current = Array.from(words.segment(after), part => part.segment)
  let start = 0, left = original.length, right = current.length
  while (start < left && start < right && original[start] === current[start]) start++
  while (left > start && right > start && original[left - 1] === current[right - 1]) { left--; right-- }
  const visible = (tokens: string[], end: number) =>
    tokens.slice(start, end).join('').replace(/\r\n?|\n/g, '↵').replace(/^\s+$/u, '空格')
  return { removed: visible(original, left), inserted: visible(current, right) }
}
