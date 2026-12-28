import { videoAssetReferenceRange, videoAssetSectionEnd, videoImageReferenceRange } from './assetReferenceName'
import type { ShotBlockingCue } from './shotBlockingDraft'
import { locationPhrase, spatialText } from './shotBlockingDescription'
import { conditionalDiagramInstruction, layoutShotDiagramSection, previousDiagramNote, shotDiagramMarkerNote } from './shotDiagramInstruction'

type ContinuityParts = { space: string; end: string; legend: string; sources: string }
type Diagram = {
  resultId: string
  imageId: string
  role: 'both' | 'start' | 'end' | 'moment'
  cue?: ShotBlockingCue
  caption: string
  compact: string
  edited?: boolean
}
type Options = {
  previous?: unknown
  draftLine?: string
  cue?: ShotBlockingCue
  revised?: boolean
  diagrams: Diagram[]
}

const heading = /^[ \t]*(?:#{1,6}[ \t]+)?(?:\[场景与动作连续性\]|【场景与动作连续性】|场景与动作连续性[：:])[ \t]*\r?$/gmu
const field = /^[ \t]*(?:[-*+][ \t]+)?(开场状态|空间与朝向|动作连续性|结束状态)[ \t]*[｜|：:][^\r\n]*/gmu

/** A pasted prompt can contain a stray empty title joined to the real reference heading. */
export function separateShotHeadings(prompt: string) {
  if (!prompt.includes('[场景与动作连续性][素材引用]') || videoImageReferenceRange(prompt) || !continuityFields(prompt)) return prompt
  return prompt.replace(/^[ \t]*\[场景与动作连续性\](?=\[素材引用\][ \t]*\r?$)/mu, '')
}

/** Only a unique, structured section is a safe destination. Never search/replace in dialogue. */
function continuityFields(prompt: string) {
  const headings = [...prompt.matchAll(heading)]
  if (headings.length !== 1) return
  const start = headings[0].index! + headings[0][0].length
  const rest = prompt.slice(start)
  const section = rest.slice(0, videoAssetSectionEnd.exec(rest)?.index)
  const fields = new Map<string, { at: number; line: string }>()
  for (const match of section.matchAll(field)) {
    if (fields.has(match[1])) return
    fields.set(match[1], { at: start + match.index!, line: match[0] })
  }
  const space = fields.get('空间与朝向')
  if (!space) return
  return { space, end: fields.get('结束状态'), action: fields.get('动作连续性') }
}

function savedParts(value: unknown): ContinuityParts | undefined {
  if (!value || typeof value !== 'object') return
  const parts = value as Partial<ContinuityParts>
  if (typeof parts.space === 'string' && typeof parts.end === 'string' && typeof parts.legend === 'string' && typeof parts.sources === 'string' &&
    !/[\r\n@]/u.test(parts.space + parts.end + parts.legend)) return parts as ContinuityParts
}

function anchor(value?: string) {
  // Keep the location and posture. Acting, props and timing are already choreographed in the shot.
  return spatialText(value).split(/[、，]/u).filter((part, i) => !i ||
    !/^(?:俯身|弯腰|伸手|双手|[左右]手(?!边|侧)|手指|指尖|低头|抬头|侧头|托住|扶住|握住|捏住|抓住|拿起|看向)/u.test(part)
  ).join('、')
}

function positions(cue: ShotBlockingCue, phase: Diagram['role'], destination = false) {
  const space: string[] = [], end: string[] = []
  if (!cue.actors.length) (phase === 'end' ? end : space).push('画面中无人')
  for (const actor of cue.actors) {
    const start = anchor(actor.position), finish = anchor(actor.endPosition)
    const moved = finish && finish !== start && !/^(?:原位|原座位|位置|站位)(?:不动|不变|未变|保持)/u.test(finish)
    const atEnd = destination && moved
    const facing = atEnd ? '' : spatialText(actor.facing)
    const direction = facing ? '，' + (/^(?:朝|面向|面朝|正对|背对|向)/u.test(facing) ? facing : '面向' + facing) : ''
    if (phase !== 'end' && (start || facing))
      space.push(actor.name + locationPhrase(atEnd ? finish : start, '在') + direction)
    if (phase === 'end' || (phase !== 'start' && moved && !atEnd)) {
      const location = moved ? finish : start
      if (location) end.push(actor.name + locationPhrase(location, '在') + (moved ? '' : direction))
    }
  }
  return { space, end }
}

function extension(line: string, label: string, points: string[]) {
  const unique = [...new Set(points)].filter(point => !line.includes(point))
  if (!unique.length) return ''
  const separator = /[。！？.!?｜|：:\s]$/u.test(line) ? '' : '。'
  return separator + label + unique.join('；') + '。'
}

function removeSuffix(line: string, suffix: string) {
  return suffix && line.endsWith(suffix) ? line.slice(0, -suffix.length) : line
}

/** The saved fragments are exact ownership evidence, not a second copy of the screenplay. */
function intact(fields: ReturnType<typeof continuityFields>, parts: ContinuityParts) {
  return !!(fields && fields.space.line.endsWith(parts.space) && (!parts.end || fields.end?.line.endsWith(parts.end)))
}

export function hasIntegratedBlocking(prompt: string, previous: unknown) {
  const parts = savedParts(previous)
  return !!parts && intact(continuityFields(prompt), parts)
}

export function assertContinuityEditable(prompt: string, previous: unknown) {
  const parts = savedParts(previous)
  if (parts && !intact(continuityFields(prompt), parts))
    throw new Error('视频的站位或结束位置已经人工修改，请先核对「场景与动作连续性」。')
}

/** Project only verified drawing text into a shot's own continuity fields. The @ files stay in the asset section. */
export function integrateShotBlocking(prompt: string, options: Options) {
  const fields = continuityFields(prompt)
  const range = fields && videoAssetReferenceRange(prompt)
  if (!fields || !range) return
  const previous = savedParts(options.previous)
  const { cue, draftLine: raw } = options
  const start = prompt[range.start - 1] === '\r' ? range.start - 1 : range.start
  const section = prompt.slice(start, range.end)
  const lines = new Set(section.split(/\r?\n/u))
  const staged = !!raw && lines.has(raw)
  const diagrams = options.diagrams.filter(row => lines.has(row.caption) || lines.has(row.compact))
  const edited = previous && !intact(fields, previous)
  if (!previous && !staged && !diagrams.some(d => d.cue)) return
  // A hand-written per-shot line takes precedence over any file description.
  if ([...lines].some(line => line.trimStart().startsWith('本镜站位（逐镜线稿）：') && line !== raw)) return

  const spaceLine = removeSuffix(fields.space.line, previous?.space ?? '')
  const endLine = removeSuffix(fields.end?.line ?? '', previous?.end ?? '')
  const space: string[] = [], end: string[] = []
  const useDraft = staged && (options.revised || !diagrams.some(row => row.cue && row.role === 'both')) && cue
  if (useDraft) {
    const positionsForShot = positions(useDraft, 'both')
    space.push(...positionsForShot.space)
    end.push(...positionsForShot.end)
  } else {
    for (const row of diagrams) {
      if (!row.cue) continue
      const points = positions(row.cue, row.role, row.edited)
      space.push(...points.space)
      end.push(...points.end)
    }
  }

  const sources = JSON.stringify(diagrams.map(row => [row.role, row.imageId, row.resultId]))
  const parts: ContinuityParts = { space: '', end: '', legend: '', sources }
  const updates: { at: number; text: string; length: number }[] = []
  // Keep a deliberate video-only correction across reloads of the very same image.
  if (previous && (edited || (!staged && (sources === previous.sources || !diagrams.some(row => row.cue))))) {
    parts.space = previous.space
    parts.end = previous.end
  } else {
    const scope = (useDraft || diagrams.find(d => d.role === 'both' || d.role === 'moment')?.cue)?.appliesTo?.replace(/[。；;]+$/u, '')
    const timed = scope && !fields.action?.line.includes(scope) &&
      (!fields.action || /(?:仅|只在|之前|之后|开始前|结束后|期间|阶段|第\s*\d|秒|切至|切回|直到|为止|[时止前后]$)/u.test(scope))
    const label = timed ? '图示范围为' + scope + '。' : ''
    const timing = space.includes('画面中无人') ? '' : '按各自出场时点，'
    parts.space = extension(spaceLine, label + timing, space)
    if (fields.end) {
      parts.end = extension(endLine, '', end.filter(point => !space.includes(point)))
      updates.push({ at: fields.end.at, length: fields.end.line.length, text: endLine + parts.end })
    } else parts.space += extension(spaceLine + parts.space, '结束时，', end)
    updates.push({ at: fields.space.at, length: fields.space.line.length, text: spaceLine + parts.space })
  }

  const eol = prompt.includes('\r\n') ? '\r\n' : '\n'
  const replacements = new Map(diagrams.map(row => [row.caption, row.compact]))
  if (diagrams.length) parts.legend = shotDiagramMarkerNote
  else if (staged && cue) {
    const legend = cue.actors.map(a => a.color + '＝' + a.name).join('、')
    parts.legend = (legend ? '站位图例：' + legend + '。' : '') + conditionalDiagramInstruction + shotDiagramMarkerNote
  } else if (previous && lines.has(previous.legend)) parts.legend = previous.legend
  const clean = section.replace(/\r?\n([^\r\n]*)/gu, (line, body: string) => {
    if ((staged && body === raw) || (previous?.legend && body === previous.legend) ||
        body === shotDiagramMarkerNote || body === previousDiagramNote) return ''
    return replacements.has(body) ? eol + replacements.get(body) : line
  })
  const at = clean.trimEnd().length
  const assets = clean.slice(0, at) + (parts.legend ? eol + parts.legend : '') + clean.slice(at)
  updates.push({ at: start, length: section.length, text: assets })
  for (const update of updates.sort((a,b) => b.at - a.at))
    prompt = prompt.slice(0, update.at) + update.text + prompt.slice(update.at + update.length)
  return { prompt: layoutShotDiagramSection(prompt), parts }
}
