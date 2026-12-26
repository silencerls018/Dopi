import { normalizeSceneCode, parseScriptScenes, screenplayDialogueLines, screenplayHeading } from './screenplayScenes'

export interface BreakdownUnit {
  id: string
  label: string
  text: string
  episode: string
}

// Keep original lines verbatim for the original skill's source_heading/quote verification.
const episodeHeading = /^(?:第\s*[\d零〇一二两三四五六七八九十百千]+\s*[集话]|EP(?:ISODE)?\.?\s*\d+[A-Z]?)(?=$|[\s：:·.、—-])/iu
const sceneHeading = /^(?:\d{1,4}\s*[-－—]\s*\d{1,4}[A-Za-z]?|SC(?:ENE)?\.?\s*[-#]?\s*\d{1,4}(?:[-－]\d+)?[A-Za-z]?|第\s*[\d零〇一二两三四五六七八九十百千]+[A-Za-z]?\s*场|场(?:次|景)\s*[：:]?\s*\d+(?:[-－]\d+)?[A-Za-z]?)(?=$|[\s，,：:·.、（(【—–-]|[日夜暮晨晚昼内外]|(?:出场角色|人物)[：:])|^(?:INT\.?\s*\/\s*EXT\.?|INT\.|EXT\.)\s+\S/iu
const compactSceneHeading = /^\d{2,4}\s+(?:晚|日|夜|清晨|白天|凌晨|暮|内|外)(?=[\s，、:：｜|])/u
const locationHeading = /^(\d{1,4})\s+(?:内景|外景|内外景|内\/外景)\s+\S/u
const strippedHeading = (line: string) => line.trim().replace(/^#{1,6}\s*|\*{2}|__/gu, '').replace(/\\$/u, '').trim()

export function isScriptHeading(line: string) {
  return !!screenplayHeading(line)
}

function numberedLocation(title: string) {
  const line = strippedHeading(title)
  const number = locationHeading.exec(line)
  if (number) return number
  // “场 1 地点 内景 日” is a location slug to the screenplay parser. The
  // upstream checker needs the whole literal line to bind its scene number.
  const slate = /^场\s+(\d{1,4})\s+\S/u.exec(line)
  return slate && screenplayHeading(line)?.scene ? slate : undefined
}

/** A missing citation can only be repaired within a single explicitly numbered scene. */
export function singleSceneSource(script: string, sc: string, sourceHeading: unknown) {
  const scenes = parseScriptScenes(script)
  if (scenes.length !== 1 || scenes[0].inferred) return
  const { heading, startLine, endLine } = scenes[0]
  if (sourceHeading !== undefined && (typeof sourceHeading !== 'string' || sourceHeading.trim() !== heading)) return
  const code = screenplayHeading(heading)?.scene?.code || numberedLocation(heading)?.[1]
  if (!code || normalizeSceneCode(sc) !== normalizeSceneCode(code)) return
  return script.split(/\r\n?|\n/u).slice(startLine, endLine + 1).join('\n')
}

/** Give the original checker the literal source line only when its numbered heading is unambiguous. */
export function withLocationHeadings(raw: Record<string, unknown>, script: string) {
  if (!Array.isArray(raw.scene_index)) return raw
  const headings = new Map<number, string[]>()
  const inlineActions = new Map<string, string | null>()
  const lines = script.split(/\r\n|[\r\n]/u).map(line => line.trim())
  const dialogue = screenplayDialogueLines(lines)
  for (const [index, title] of lines.entries()) {
    if (dialogue.has(index)) continue
    const match = numberedLocation(title)
    const action = title.indexOf('△')
    const heading = action < 0 ? title : title.slice(0, action).trimEnd()
    const stripped = strippedHeading(heading)
    if (match || sceneHeading.test(stripped) || compactSceneHeading.test(stripped)) {
      // A standalone title or a repeated prefix must keep the checker's exact-line rules.
      inlineActions.set(heading, action < 0 || inlineActions.has(heading) ? null : title)
    }
    if (match) {
      const number = Number(match[1])
      const lines = headings.get(number)
      if (lines) lines.push(title)
      else headings.set(number, [title])
    }
  }
  const counts = new Map<number, number>()
  const explicit = new Map<string, number>()
  const packed = new Set<string>()
  for (const scene of raw.scene_index) {
    if (typeof scene?.source_heading === 'string') {
      const title = scene.source_heading.trim()
      const episode = episodeHeading.exec(title)
      const candidate = episode && inlineActions.get(title.slice(episode[0].length).trimStart())
      if (candidate && !lines.includes(title)) {
        throw new Error('第 ' + scene.sc + ' 场原文标题找不到：' + title + '。请按原文整行填写 source_heading：' + candidate)
      }
      const bound = inlineActions.get(title) ?? title
      explicit.set(bound, (explicit.get(bound) ?? 0) + 1)
    } else if (/^\d+$/u.test(scene?.sc)) {
      counts.set(Number(scene.sc), (counts.get(Number(scene.sc)) ?? 0) + 1)
    } else if (typeof scene?.sc === 'string') {
      // The pinned checker already reads e.g. "271 外景 …" as episode 27, scene 1.
      const parts = /^(\d+)-(\d+)$/u.exec(scene.sc)
      if (parts && Number(parts[2]) < 10) packed.add(Number(parts[1]) + '-' + Number(parts[2]))
    }
  }
  const bindings = new Map<number, string>()
  for (const [number, lines] of headings) {
    const remaining = lines.filter(title => {
      const count = explicit.get(title) ?? 0
      if (!count) return true
      explicit.set(title, count - 1)
      return false
    })
    if (!remaining.length) continue
    if (remaining.length === 1 && counts.get(number) === 1) bindings.set(number, remaining[0])
    else if (counts.has(number)) throw new Error('原文场号 ' + number + ' 重复，请核对对应场次的原文标题。')
    else if (!packed.has(Math.floor(number / 10) + '-' + number % 10)) {
      throw new Error('工作稿漏列原文场次：' + remaining[0])
    }
  }
  let changed = false
  const scenes = raw.scene_index.map(scene => {
    if (!scene) return scene
    let title
    if (typeof scene.source_heading === 'string') title = inlineActions.get(scene.source_heading.trim())
    else if (scene.source_heading == null && /^\d+$/u.test(scene.sc)) title = bindings.get(Number(scene.sc))
    if (!title) return scene
    changed = true
    return { ...scene, source_heading: title }
  })
  return changed ? { ...raw, scene_index: scenes } : raw
}

/** Old analysis jobs are verified against their own segmentation, including the original source labels. */
function legacyHeading(line: string, recognizeLocations: boolean) {
  const text = line.trim().replace(/^#{1,6}\s*|\*{2}/gu, '').trim()
  if (episodeHeading.test(text)) return { episode: text }
  if (recognizeLocations && locationHeading.test(strippedHeading(line))) return { scene: { label: line.trim() } }
  if (sceneHeading.test(text) || compactSceneHeading.test(text)) return { scene: { label: text } }
}

export function splitBreakdownUnits(script: string, mode: boolean | 'legacy' = true): BreakdownUnit[] {
  if (!script.trim()) throw new Error('请先选择剧本原文。')
  const units: BreakdownUnit[] = []
  let start = 0
  let label = ''
  let episode = ''
  let hasScene = false
  function finish(end: number) {
    const text = script.slice(start, end)
    if (text.trim()) units.push({ id: 'unit-' + (units.length + 1), label: label || episode || '剧本正文', episode, text })
    start = end
  }
  const lines = script.split(/\r\n?|\n/u)
  const dialogue = mode === true ? screenplayDialogueLines(lines) : undefined
  let offset = 0
  for (const [i, line] of lines.entries()) {
    const at = offset
    offset += line.length
    offset += script.startsWith('\r\n', offset) ? 2 : 1
    if (!line || dialogue?.has(i)) continue
    const header = mode === true ? screenplayHeading(line) : legacyHeading(line, mode === 'legacy')
    if (!header) continue
    if (header.episode) {
      if (hasScene || episode) finish(at)
      episode = header.episode
      label = episode
      hasScene = false
    }
    if (header.scene) {
      if (hasScene) finish(at)
      label = locationHeading.test(strippedHeading(line)) ? line.trim() : header.scene.label
      hasScene = true
    }
  }
  finish(script.length)
  return units
}
