import { resolveManualScene } from './manualSceneInput'

export type SceneBoundaryOptions = {
  /** Zero-based lines in the same revision passed to parseScriptScenes. */
  splitBefore?: readonly number[]
  mergeBefore?: readonly number[]
}

export type ScriptScene = {
  id: string
  code: string
  title: string
  heading: string
  startLine: number
  endLine: number
  episode?: string
  virtual?: boolean
  inferred?: boolean
  reason?: 'initial' | 'time' | 'parallel' | 'location' | 'manual'
}

type Heading = { episode?: string; scene?: { code: string; label: string } }

const episodeMark = /^(?:第\s*(\d+|[零〇一二两三四五六七八九十百千]+)\s*[集话]|EP(?:ISODE)?\.?\s*#?\s*(\d+[A-Z]?))(?=$|[\s:·.,、—–【[-]|第|SC)/iu
const groupMark = /^(?:SC(?:ENE)?\.?\s*[-#:]?\s*\d{1,4}(?:-\d{1,4})?[A-Z]?|场(?:次|景)\s*:?\s*(?:\d{1,4}(?:-\d{1,4})?[A-Z]?|[零〇一二两三四五六七八九十百千]+))(?=$|[\s,:·.、(【–—-]|[日夜暮晨晚昼内外]|(?:出场角色|人物):)/iu
const numberedMark = /^(\d{1,4}\s*[-.]\s*\d{1,4}[A-Z]?)(?=$|[\s,:·.、(【–—-]|\p{Script=Han})/iu
const chineseMark = /^第\s*(?:\d+[A-Z]?|[零〇一二两三四五六七八九十百千]+)\s*场(?!比赛|考试|演出|球赛|演唱会|戏(?!院)|[大暴]?[雨雪](?:落|停|过|下|来|将|刚|后|$))/iu
const englishSlug = /^(?:(\d{1,4}[A-Z]?)[.\s]+)?(?:INT\.?\s*\/\s*EXT\.?|EXT\.?\s*\/\s*INT\.?|I\/E\.?|INT\.|EXT\.|EST\.)\s+\S/iu
const timeMark = /^(?:日|夜|晨|昏|暮|昼|晚|白天|早晨|早上|凌晨|清晨|上午|中午|午后|下午|傍晚|黄昏|深夜|午夜|夜晚|夜间)$/u
const locationMark = /^(?:内|外|内外)景?$/u
const compactLocation = /^(\d{2,4})\s+(?:晚|日|夜|清晨|白天|凌晨|暮|内|外)(?=[\s,、:|])/u
const normalized = (text: string) => text.normalize('NFKC').replace(/[–—]/gu, '-').toUpperCase()
const trimmedLabel = (line: string) => line.trim().replace(/^#{1,6}\s*|\*{2}|__/gu, '').replace(/\\$/u, '').trim()

/** Brackets in titles and dialogue remain part of the source. Unwrap only the leading slate fields. */
function unwrapSlate(label: string) {
  if (!/^[【［[]/u.test(label)) return label
  return label.replace(/^(?:【([^】]+)】|［([^］]+)］|\[([^\]]+)\])\s*/u, '$1$2$3 ').trim()
}

function ordinal(value: string) {
  if (/^\d+[A-Z]?$/u.test(value)) return value.replace(/^0+(?=\d)/u, '')
  return resolveManualScene('第' + value + '场', []).scene.id
}

/** Exact comparison keys, never a substring lookup. Keep the author's label for display. */
export function normalizeSceneCode(code: string): string {
  let text = normalized(unwrapSlate(code.trim())).replace(/\s+/gu, '')
  const parent = episodeMark.exec(text)
  if (parent) text = unwrapSlate(text.slice(parent[0].length).replace(/^[·:,-]/u, ''))
  const scene = text.replace(/^(?:SC(?:ENE)?\.?[-#:]*|场(?:次|景):?)/u, '')
  const digits = /^(?:(\d+)[.-])?(\d+[A-Z]?)$/u.exec(scene)
  const chinese = /^第?(\d+[A-Z]?|[零〇一二两三四五六七八九十百千]+)场?$/u.exec(scene)
  const local = digits ? digits[2].replace(/^0+(?=\d)/u, '') : chinese && ordinal(chinese[1])
  if (!local) return normalized(code.trim())
  const episode = digits?.[1] ?? parent?.[1] ?? parent?.[2]
  return episode ? ordinal(episode) + '-' + local : local
}

/** Require explicit spatial and temporal fields for a trailing slug, e.g. “船舱 内 夜”. */
function locationSlug(text: string, numbered: boolean) {
  if (text.length > 120 || /[。!?;“”「」"…]/u.test(text)) return false
  const parts = text.replace(/内\s*\/\s*外/gu, '内外').split(/[\s·|,、:/.-]+/u)
  if (parts.length < 2 || !parts.at(-1)) return false
  const [first, second] = parts
  if (locationMark.test(first) && (numbered || first.endsWith('景'))) return true
  if (parts.length < 3) return false
  const pair = (a: string, b: string) => timeMark.test(a) && locationMark.test(b)
    || locationMark.test(a) && timeMark.test(b)
  if (pair(first, second)) return true
  if (/:|^(?:字幕|画面|对白|旁白|镜头|画外音|时间|人物|角色|道具|备注|△|▲)/u.test(text)) return false
  if (parts.length > 3 && /[,、]/u.test(text)) return false
  return pair(parts.at(-2)!, parts.at(-1)!)
}

// A time range, lens, aspect ratio or section of a character brief can look exactly like a scene number.
const measurement = /^(?:秒|毫秒|分钟|小时|天后|个|帧|倍速|分秒|公里|厘米|毫米|公斤|米(?:长|宽|高|外|远)|张照片|(?:米|元|倍|度|天|年|张|组|条|页|幅)(?=$|[\s,。:、])|(?:MS|S|MM|CM|KM|FPS|HZ|KG|X)\b|:\s*\d)/u
const outlineItem = /^(?:角色(?:介绍|设定|小传|简介)|人物(?:关系|介绍|小传|设定|简介)|(?:女主|男主|反派|配角)(?:角|简介|小传|设定|[ :])|世界观|剧情(?:梗概|简介)|场景(?:设定|清单)|拍摄(?:说明|参数)|注意事项)/u

function readSceneMark(text: string): string | undefined {
  const number = numberedMark.exec(text)
  if (number) {
    const after = text.slice(number[0].length).trimStart()
    // Slates may be tightly packed (2-1日 内…). Exclude scores, dates and measurements.
    if (/^[-.]\s*\d|^(?:比分|打平|战平|平局|比平|落后|领先|获胜|击败)/u.test(after) || measurement.test(after)) return
    if (number[0].endsWith('S') && (number[0].includes('.') || /^0+\s*-/u.test(number[0]) || /[。!?]/u.test(after)
      || /^(?:后|内|镜头|画面|特写|近景|中景|全景|远景|[,:|【])/u.test(after))) return
    if (number[0].includes('.') && (outlineItem.test(after) ||
      after && !/^[\s:、·(【日夜内外晨暮]/u.test(text.slice(number[0].length)))) return
    return number[1].replace(/\s+/gu, '')
  }
  const named = chineseMark.exec(text) ?? groupMark.exec(text)
  if (named) {
    const title = text.slice(named[0].length)
    if (/^[\p{Script=Han}]/u.test(title) && /[。!?]/u.test(title) && !/[△▲]/u.test(title)) return
    return named[0].replace(/\s+/gu, '')
  }
  const english = englishSlug.exec(text)
  if (english) return english[1] ?? /#(\d+(?:-\d+)?[A-Z]?)#$/iu.exec(text)?.[1] ?? ''
  const compact = compactLocation.exec(text)
  if (compact && !/^\d+\s+日[,、:]/u.test(text)) return compact[1]
  const production = /^(\d{1,4}[A-Z]?)(?:\s*[.、]\s*|\s+)(.+)$/iu.exec(text)
  if (production && locationSlug(production[2], true)) return production[1]
  // Unnumbered slugs require a location. Don't turn a sentence or dialogue into a scene.
  if (locationSlug(text, false)) return ''
}

/** Common explicit headers. The reader/asset workflow must never split on narrative guesses. */
export function screenplayHeading(line: string): Heading | undefined {
  const label = trimmedLabel(line)
  if (!label) return
  const fields = unwrapSlate(label)
  // Lower-case seconds alone, as in a shot timing table. Upper-case S can also be an insertion slate.
  if (/^\d{1,4}\s*[-–—]\s*\d{1,4}s$/u.test(fields)) return
  const text = normalized(fields)
  const ep = episodeMark.exec(text)
  const rest = ep ? unwrapSlate(text.slice(ep[0].length).replace(/^[\s:·.,、-]+/u, '')) : text
  const code = readSceneMark(rest)
  if (code === undefined) return ep ? { episode: fields } : undefined
  // Preserve the literal source heading for the pinned asset-index checker.
  const scene = { code, label }
  return ep ? { episode: fields.slice(0, ep[0].length), scene } : { scene }
}

type Reason = NonNullable<ScriptScene['reason']>
type Start = { line: number; code?: string; reason?: Reason }
type Series = { episode?: string; episodeNumber?: string; start: number; end: number; starts: Start[] }

const quoteEnds: Record<string, string> = { '“': '”', '「': '」', '『': '』', '"': '"' }
/** A complete cross-line quote can contain a literal scene slate. An unclosed quote must not hide later scenes. */
export function screenplayDialogueLines(lines: readonly string[]) {
  const protectedLines = new Set<number>()
  let close = ''
  let start = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^\s*(?:(?:字幕|旁白|画外音|独白|对白|台词)\s*[:：]|[【[]字幕[】\]]\s*[:：]?|\d{2}:\d{2}(?::\d{2})?[,.]\d{3}\s*-->.+)\s*$/u.test(line))
      protectedLines.add(i + 1)
    if (!/[“”「」『』"]/u.test(line)) continue
    for (const match of line.matchAll(/[“”「」『』"]/gu)) {
      const quote = match[0]
      if (quote === '"' && close === quote && (!match.index || /[:：]/u.test(line[match.index - 1])) &&
        /\S/u.test(line[match.index + 1] || '')) {
        start = i
        continue
      }
      if (quote === close) {
        for (let j = start + 1; j <= i; j++) protectedLines.add(j)
        close = ''
      } else if ((!close || close === quoteEnds[quote]) && quoteEnds[quote]) {
        if (quote === '"' && match.index && !/[\s:：，,]/u.test(line[match.index - 1])) continue
        close = quoteEnds[quote]
        start = i
      }
    }
  }
  return protectedLines
}

const timeShift = /^(?:次日|翌日|翌晨|第二天|隔天|当晚|次年|许?多年后|(?:几|数|半|[一二两三四五六七八九十\d]+)(?:个?月|年|日|天|周|星期)后)(?:一早|清晨|早晨|早上|凌晨|上午|中午|午后|下午|傍晚|黄昏|晚上|深夜|夜里)?(?:[，,。:：、\s]|$)/u
const place = /^(?:在|远在|位于)?[\p{Script=Han}A-Za-z0-9·]{0,14}(?:机库|塔台|机场|站台|车站|码头|医院|学校|宿舍|客厅|卧室|厨房|审讯室|办公室|会议室|病房|教室|门口|桥上|广场|街头|街道|楼顶|走廊|天台|港口|店里|村口|海边|大堂|大厅|公园|餐厅|餐馆|咖啡馆|咖啡店|酒吧|酒店|工厂|仓库|停车场|地下室|操场|图书馆|实验室|警局|派出所|出租屋|老宅|书房|家中|车内|车厢|地铁站)(?:[里内外上旁前下]|[，,。:：的\s夜日·]|响起|传来|亮起|陷入|$)/u
const mention = /(?:说起|提起|想起|想到|想念|提到|谈论|望向|看向|看着|看见|回忆|打听|聊起|听说|离开|前往|走向|赶往|路过)/u
const cut = /^(?:转场[至到：:]|切换?[至到]|转至|(?:镜头|画面)(?:切换?|转)[至到])[\s：:，,]*/u

function storyTransition(line: string): Reason | undefined {
  const text = line.replace(/^[△▲]\s*/u, '')
  if (timeShift.test(text)) return 'time'
  const parallel = /^(?:与此同时|同一时间|同一时刻|另一边|另一头)[，,。:：\s]+/u.exec(text)
  const transition = parallel ?? cut.exec(text)
  if (!transition) return
  const target = text.slice(transition[0].length)
  const location = place.exec(target)?.[0]
  if (location && !mention.test(location)) return parallel ? 'parallel' : 'location'
}

// Infer only between whole paragraphs in prose without explicit scenes. A short line,
// a change of speaker, or a mention of another place isn't enough on its own.
function narrativeStarts(lines: string[], part: Series, dialogue: Set<number>): Start[] {
  const found: Start[] = []
  let start = -1
  let length = 0
  for (let i = part.start; i <= part.end; i++) {
    const line = lines[i].trim()
    if (!line) continue
    if (start < 0) start = i
    const reason = !dialogue.has(i) && length >= 6 && (line.length >= 5 || i < part.end) ? storyTransition(line) : undefined
    if (reason) {
      found.push({ line: i, reason })
      length = 0
    }
    length += line.length
  }
  if (start !== -1 && (found.length || part.episode)) found.unshift({ line: start, reason: 'initial' })
  return found
}

function withManualBoundaries(lines: string[], part: Series, merged: Set<number>, added: Set<number>, dialogue: Set<number>) {
  const auto = part.starts.length ? part.starts : narrativeStarts(lines, part, dialogue)
  if (!added.size && !merged.size) return auto
  const result: Start[] = []
  const byLine = new Map(auto.map(item => [item.line, item]))
  let first = -1
  for (let i = part.start; i <= part.end; i++) {
    if (!lines[i].trim()) continue
    if (first < 0) first = i
    const item = byLine.get(i)
    if (added.has(i)) {
      if (!result.length && i > first) result.push({ line: first, reason: 'manual' })
      result.push({ ...item, line: i, reason: 'manual' })
    } else if (item && merged.has(i) && result.length) {
      result[result.length - 1].reason = 'manual'
    } else if (item) result.push(item)
  }
  return result
}

function scopedCode(code: string, episodeNumber?: string) {
  if (!episodeNumber || !code) return code
  const local = normalizeSceneCode(code)
  return local.includes('-') ? code : episodeNumber + '-' + local
}

export function parseScriptScenes(text: string, options?: SceneBoundaryOptions): ScriptScene[] {
  if (!text?.trim()) return []
  const lines = text.split(/\r\n?|\n/u)
  const dialogue = screenplayDialogueLines(lines)
  const merged = new Set(options?.mergeBefore)
  const added = new Set(options?.splitBefore)
  const parts: Series[] = []
  let part: Series = { start: 0, end: lines.length - 1, starts: [] }
  for (let i = 0; i < lines.length; i++) {
    if (dialogue.has(i)) continue
    const header = screenplayHeading(lines[i])
    if (!header) continue
    if (header.episode) {
      part.end = i - 1
      parts.push(part)
      const match = episodeMark.exec(normalized(header.episode))
      const episodeNumber = match && (match[1] || match[2])
      part = { start: header.scene ? i : i + 1, end: lines.length - 1, starts: [],
        episode: header.episode, episodeNumber: episodeNumber ? ordinal(episodeNumber) : undefined }
    }
    if (header.scene) part.starts.push({ line: i, code: scopedCode(header.scene.code, part.episodeNumber) })
  }
  parts.push(part)
  const reserved = new Set(parts.flatMap(p => p.starts.map(item => normalizeSceneCode(item.code || ''))))
  const scenes: ScriptScene[] = []
  const sequence = new Map<string, number>()
  for (const section of parts) {
    const starts = withManualBoundaries(lines, section, merged, added, dialogue)
    const prefix = section.episodeNumber || '1'
    for (let i = 0; i < starts.length; i++) {
      const { line, code: original, reason } = starts[i]
      const heading = lines[line].trim()
      let code = original
      if (!code) {
        let next = (sequence.get(prefix) ?? 0) + 1
        while (reserved.has(prefix + '-' + next)) next++
        code = prefix + '-' + next
        sequence.set(prefix, next)
      }
      const label = heading.length > 44 ? Array.from(heading.slice(0, 90)).slice(0, 43).join('') + '…' : heading
      scenes.push({
        id: 'scene-' + (scenes.length + 1), code, heading: original === undefined ? label : heading,
        title: original ? heading : code + ' ' + label,
        startLine: line, endLine: (starts[i + 1]?.line ?? (section.end + 1)) - 1,
        ...(section.episode && { episode: section.episode }),
        ...(!original && { virtual: true }), ...(original === undefined && { inferred: true }),
        ...(reason && { reason }),
      })
    }
  }
  return scenes
}
