import type { ScriptLink } from './scriptLinks'
import type { ScriptScene } from './scriptOutline'
import { deliveryFingerprint } from './directorDeliveryRevision'

function ranges(source: string, scenes: ScriptScene[]) {
  const lines = [0]
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') lines.push(i + 1)
  const leading = source.slice(0, source.length - source.trimStart().length).split('\n').length - 1
  const entries = scenes.map(s => ({
    code: s.code, start: lines[s.startLine + leading], end: (lines[s.endLine + leading + 1] ?? source.length + 1) - 1,
  }))
  const byCode = new Map<string, typeof entries[number] | null>()
  for (const item of entries) byCode.set(item.code, byCode.has(item.code) ? null : item)
  const full = { start: 0, end: source.length, code: '' }
  byCode.set('', full)
  return { full, entries, byCode }
}

// Preserve the original occurrence through a boundary change, including repeated dialogue.
// A spanning quote can still be located in the full manuscript. Never guess a new occurrence.
export function moveSceneLinks(links: ScriptLink[], before: string, previous: ScriptScene[], after: string, next: ScriptScene[]) {
  const old = ranges(before, previous)
  const current = ranges(after, next)
  const delta = after.length - before.length
  let head = 0, tail = before.length
  while (head < before.length && before[head] === after[head]) head++
  while (tail > head && tail + delta > head && before[tail - 1] === after[tail + delta - 1]) tail--
  return links.map(link => {
    const prior = old.byCode.get(link.sceneCode)
    // Keep the node accessible in the full view even when its original text is gone.
    const stale = { ...link, sceneCode: '', unique: false, fingerprint: 'unresolved' }
    if (!prior) return stale
    const scope = before.slice(prior.start, prior.end)
    let offset = link.start
    if (deliveryFingerprint(scope) !== link.fingerprint) {
      offset = scope.indexOf(link.text)
      if (!link.unique || offset < 0 || offset !== scope.lastIndexOf(link.text)) return stale
    }
    if (!scope.startsWith(link.text, offset)) return stale
    const original = prior.start + offset
    if (original + link.text.length > head && original < tail) return stale
    const at = original >= tail ? original + delta : original
    if (!after.startsWith(link.text, at)) return stale
    const found = current.entries.find(item => item.start <= at && at + link.text.length <= item.end)
    const range = found && current.byCode.get(found.code) || current.full
    const text = after.slice(range.start, range.end)
    return { ...link, sceneCode: range.code, start: at - range.start, fingerprint: deliveryFingerprint(text),
      unique: text.indexOf(link.text) === text.lastIndexOf(link.text) }
  })
}
