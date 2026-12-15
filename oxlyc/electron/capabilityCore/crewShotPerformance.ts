import type { Performance, Shot } from './crewDeliveryContract'
import type { PerformanceTiming } from './crewPerformanceTimeline'

export type PerformanceWindow = { shot: Shot; start: number; end: number }

function reactionCue(row: PerformanceTiming, text: string, events: Map<string, Performance>) {
  if (!row.trigger) return ''
  const { eventId, at, cue } = row.trigger
  if (at === row.start && text.includes(cue)) return ''
  const source = events.get(eventId)!.text
  // Do not render words from a line of dialogue a second time as the reaction cue.
  const quoted = [...source.matchAll(/“([^”]*)”|「([^」]*)」|『([^』]*)』|"([^"]*)"|‘([^’]*)’/gu)]
  const quote = quoted.find(match => match.slice(1).some(phrase => phrase?.includes(cue)))
  if (quote) {
    const speech = /(?:说|道|问|答|喊|念|低语|said|asked)[：:\s]*$/iu.test(source.slice(0, quote.index))
    return speech ? `（回应${at}秒处的对白）` : `（由${at}秒处触发）`
  }
  if (/(?:说|问|答|念|喊|said|asked)[ \t]*[：:]/iu.test(source)) return `（回应${at}秒处）`
  // With unmatched quotes the source does not establish which words were spoken.
  if ((source.match(/[“”「」『』"‘’]/gu)?.length ?? 0) !== quoted.length * 2) return `（回应${at}秒处）`
  return `（${at}秒，${cue}）`
}

function stateAtCut(shot: Shot, activeText: string[], finalActions: Set<string>) {
  const state = shot.worldContinuity?.end
  if (!state || !Array.isArray(state.characters) || !Array.isArray(state.props)) return shot.summary?.trim() || shot.framing
  const facts: string[] = []
  for (const actor of state.characters) {
    if (!actor?.name || typeof actor.actionPhase !== 'string' || !activeText.some(text => text.includes(actor.name))) continue
    const phase = actor.actionPhase.startsWith(actor.name) ? actor.actionPhase : actor.name + '：' + actor.actionPhase
    facts.push(!actor.gazeTarget || phase.includes(actor.gazeTarget) ? phase : phase + '（视线：' + actor.gazeTarget + '）')
    finalActions.add(actor.name + actor.actionPhase.replace(/[。.!！]+$/u, ''))
  }
  if (!facts.length) {
    for (const prop of state.props) if (prop?.name && prop.state && activeText.some(text => text.includes(prop.name))) facts.push(prop.name + '：' + prop.state)
  }
  return facts.length ? facts.join('；') : state.dialoguePhase + '　' + state.sound
}

/** A cue can straddle a cut. The listener can react when its last character is played. */
export function cueAtShot(source: PerformanceTiming, windows: PerformanceWindow[], trigger: NonNullable<PerformanceTiming['trigger']>) {
  const parts = source.shotSegments!
  const full = parts.join('')
  let offset = 0
  return parts.some((part, i) => {
    const from = offset
    offset += part.length
    const window = windows[i]
    if (!window || trigger.at < window.start || trigger.at > window.end) return false
    const index = full.indexOf(trigger.cue, Math.max(0, from - trigger.cue.length + 1))
    return index >= 0 && index + trigger.cue.length <= offset
  })
}

export function compactPerformance(windows: PerformanceWindow[], timing: PerformanceTiming[], events: Map<string, Performance>,
  spans: Map<string, PerformanceWindow[]>, originals: Performance[]) {
  const ordered = [...timing].sort((a, b) => a.start - b.start)
  const originalEvents = new Map(originals.map(event => [event.id, event]))
  const performanceByShot = new Map<string, string>()
  const finalActionsByShot = new Map<string, Set<string>>()
  for (const window of windows) {
    const lines: string[] = []
    const finalActions = new Set<string>()
    const unsliced: string[] = []
    for (const row of ordered) {
      const covered = spans.get(row.eventId)!
      const index = covered.indexOf(window)
      if (index < 0) continue
      const spansCuts = covered.length > 1 && !row.shotSegments
      if (spansCuts) unsliced.push(events.get(row.eventId)!.text)
      if (spansCuts && index > 0) continue
      const text = row.shotSegments?.[index] ?? events.get(row.eventId)!.text
      const start = Math.max(row.start, window.start)
      const end = spansCuts ? row.end : Math.min(row.end, window.end)
      const cue = index === 0 ? reactionCue(row, text, originalEvents) : ''
      let subject = ''
      if (row.shotSegments || row.segmentText) {
        const original = originalEvents.get(row.eventId)!.text
        const actors = window.shot.worldContinuity?.end?.characters
        const cast = Array.isArray(actors) ? actors.filter(person => person?.name && original.includes(person.name)) : []
        const name = row.performer ?? (cast.length === 1 && original.startsWith(cast[0].name) ? cast[0].name : '')
        if (name && !text.trimStart().startsWith(name)) subject = name + '：'
      }
      lines.push(`${spansCuts ? '跨镜 ' : ''}${start}–${end}秒\u3000${subject}${cue}${text}`)
      if (end === window.end) {
        const last = text.trim().replace(/[。.!！]+$/u, '').split(/[。！？\n]/u).at(-1)?.trim()
        if (last) finalActions.add(last)
      }
    }
    // A legacy shot summary may anticipate a later action. Only the actual cut state
    // establishes where the performance has reached; the unsliced event keeps its own clock.
    const environmentWithEvents = window.shot.environmentOnly && lines.length > 0
    if (unsliced.length) lines.push(`${window.end}秒切点\u3000${stateAtCut(window.shot, unsliced, finalActions)}`)
    if (window.shot.environmentOnly && !lines.length) lines.push(`${window.start}–${window.end}秒\u3000${window.shot.summary || window.shot.framing}`)
    if (environmentWithEvents || (window.shot.environmentOnly && unsliced.length)) lines.unshift('画面只见环境或物件。')
    performanceByShot.set(window.shot.id, lines.join('\n'))
    finalActionsByShot.set(window.shot.id, finalActions)
  }
  return { performanceByShot, finalActionsByShot }
}
