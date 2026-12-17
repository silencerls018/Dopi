import { splitBreakdownUnits } from '../../../../electron/shared/drama/originalBreakdownUnits'

export type ReadingPage = { start: number; end: number; label: string }
const PAGE_CHARS = 6200

/** Use the same scene boundaries as script analysis. Keep huge lines out of the DOM. */
export function scriptReaderPages(text: string): ReadingPage[] {
  if (!text.trim()) return []
  const pages: ReadingPage[] = []
  // Bound segmentation cost on line-heavy logs, subtitles and spreadsheets.
  const dense = text.length > 100000 && text.split(/\r\n|[\r\n]/u, 25000).length >= 25000
  const units = dense ? [{ text, label: '' }] : splitBreakdownUnits(text)
  let start = 0
  for (const unit of units) {
    const limit = start + unit.text.length
    const label = unit.label === '剧本正文' ? '' : unit.label.slice(0, 64)
    let part = 1
    while (start < limit) {
      let end = Math.min(start + PAGE_CHARS, limit)
      if (end < limit) {
        const line = text.slice(start, end).lastIndexOf('\n')
        if (line > PAGE_CHARS / 2) end = start + line + 1
        else if (/[\uD800-\uDBFF\r]/u.test(text[end - 1])) end--
      }
      pages.push({ start, end, label: part > 1 && label ? label + ' · ' + part : label })
      start = end
      part++
    }
  }
  return pages
}

/** Literal, bidirectional, wrapping search, without allocating a list of all matches. */
export function searchScript(text: string, pages: ReadingPage[], query: string, from: number, previous = false) {
  if (!query.trim()) return null
  let offset = previous ? (from < 0 ? -1 : text.lastIndexOf(query, from)) : text.indexOf(query, from)
  if (offset < 0) offset = previous ? text.lastIndexOf(query) : text.indexOf(query)
  if (offset < 0) return null
  return { offset, page: pages.findIndex(item => item.end > offset) }
}
