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

/** Give the original checker the literal source line only when its numbered heading is unambiguous. */
export function withLocationHeadings(raw: Record<string, unknown>, script: string) {
  if (!Array.isArray(raw.scene_index)) return raw
  const headings = new Map<number, string[]>()
  for (const line of script.split(/\r\n|[\r\n]/u)) {
    const title = line.trim()
    const match = locationHeading.exec(strippedHeading(title))
    if (match) {
      const number = Number(match[1])
      const lines = headings.get(number)
      if (lines) lines.push(title)
      else headings.set(number, [title])
    }
  }
  if (!headings.size) return raw
  const counts = new Map<number, number>()
  const explicit = new Map<string, number>()
  const packed = new Set<string>()
  for (const scene of raw.scene_index) {
    if (typeof scene?.source_heading === 'string') {
      const title = scene.source_heading.trim()
      explicit.set(title, (explicit.get(title) ?? 0) + 1)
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
    if (!scene || scene.source_heading != null || !/^\d+$/u.test(scene.sc)) return scene
    const title = bindings.get(Number(scene.sc))
    if (!title) return scene
    changed = true
    return { ...scene, source_heading: title }
  })
  return changed ? { ...raw, scene_index: scenes } : raw
}

export function splitBreakdownUnits(script: string, recognizeLocationHeadings = true): BreakdownUnit[] {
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
  for (const match of script.matchAll(/[^\r\n]+/gu)) {
    const line = match[0].trim().replace(/^#{1,6}\s*|\*{2}/gu, '').trim()
    const isLocation = recognizeLocationHeadings && locationHeading.test(strippedHeading(match[0]))
    if (episodeHeading.test(line)) {
      if (hasScene || episode) finish(match.index!)
      episode = line
      label = line
      hasScene = false
    } else if (sceneHeading.test(line) || compactSceneHeading.test(line) || isLocation) {
      if (hasScene) finish(match.index!)
      label = isLocation ? match[0].trim() : line
      hasScene = true
    }
  }
  finish(script.length)
  return units
}
