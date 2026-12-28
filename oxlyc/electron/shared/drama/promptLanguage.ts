import type { DramaAsset } from './model'

export type DramaPromptLanguage = 'en' | 'zh'
export type DramaPromptText =
  | { kind: 'single'; text: string }
  | { kind: 'pair'; zh: string; en: string }
  | { kind: 'ambiguous'; text: string }

const languageName = /^(?:english|en|英文|英语)(?:\s*(?:version|prompt)|版(?:本)?|提示词)?$/iu
const chineseName = /^(?:chinese|zh(?:-cn)?|中文|简体中文|汉语)(?:\s*(?:version|prompt)|版(?:本)?|提示词)?$/iu
const promptField = /^(?:final prompt|positive prompt|negative prompt|edit prompt|prompt|最终提示词|正向提示词|成品提示词|提示词正文|提示词|负向提示词|反向提示词|负面提示词|编辑提示词|编辑指令)$/iu

function cleanLabel(label: string): string {
  return label.trim().replace(/^#{1,6}\s+|^[-*]\s+/u, '').replace(/[*_]/gu, '')
    .replace(/[：:]$/u, '').trim().replace(/^[【[](.+)[】\]]$/u, '$1').trim()
}

function readHeading(label: string) {
  const cleaned = cleanLabel(label)
  const qualified = /^(.+?)\s*[(（]([^()（）]+)[）)]$/u.exec(cleaned)
  const field = qualified && promptField.test(qualified[1]) ? qualified[1] : undefined
  const name = field && qualified ? qualified[2].trim() : cleaned
  const language: DramaPromptLanguage | undefined = languageName.test(name) ? 'en' : chineseName.test(name) ? 'zh' : undefined
  return language ? { language, field } : undefined
}

/** Accepts a heading label, independently of which field its author chose to localize. */
export function dramaHeadingLanguage(label: string): DramaPromptLanguage | undefined {
  return readHeading(label)?.language
}

// Mask quoted signs, code, and inline literals without changing offsets in the original UTF-16 string.
function maskLiterals(text: string) {
  const literals = /```[\s\S]*?(?:```|$)|~~~[^\n]*\n[\s\S]*?(?:~~~|$)|`[^`\n]+`|"[^"\n]*"|“[^”]*”|「[^」]*」|『[^』]*』|‘[^’\n]*’|(?<![\p{L}\d])'[^'\n]+'(?![\p{L}\d])/gu
  return text.replace(literals, literal => literal.replace(/[^\r\n]/g, '\uFFFC'))
}

type Marker = { start: number; end: number; language: DramaPromptLanguage; field?: string }
function markers(masked: string): Marker[] {
  const found: Marker[] = []
  let offset = 0
  for (const line of masked.split('\n')) {
    const prefix = /^\s*(?:#{1,6}\s+|[-*]\s+)?(?:\*\*|__)?/u.exec(line)![0]
    const rest = line.slice(prefix.length)
    // Markdown headings, [EN]/【中文】 wrappers, and conventional labels ending in a colon.
    const label = /^(?:([【[][^【】[\]\n]{1,70}[】\]])(?:\s*[:：])?|([^:：\n]{1,70}?)\s*[:：]|(.{1,70}?)\s*$)(?:\*\*|__)?[ \t]*/u.exec(rest)
    let firstEnd = 0
    if (label) {
      const heading = readHeading(label[1] ?? label[2] ?? label[3])
      if (heading) {
        firstEnd = prefix.length + label[0].length
        found.push({ ...heading, start: offset, end: offset + firstEnd })
      }
    }
    for (const match of line.matchAll(/(?:English|Chinese|英文|中文)(?:\s*(?:prompt|version)|提示词|版(?:本)?)?[：:][ \t]*/giu)) {
      const index = match.index!
      if (index < firstEnd) continue
      const preceding = line.slice(firstEnd, index)
      const language = dramaHeadingLanguage(match[0])
      if (!language || !preceding.trim()) continue
      const separated = /[.!?。！？；;][ \t]*$/u.test(preceding) ||
        /\s$/u.test(preceding) && (firstEnd > 0 || hasProse(preceding, language === 'en' ? 'zh' : 'en'))
      if (separated) found.push({ language, start: offset + index, end: offset + index + match[0].length })
    }
    offset += line.length + 1
  }
  return found
}

function hasProse(text: string, lang: DramaPromptLanguage) {
  const han = text.match(/\p{Script=Han}/gu)?.length ?? 0
  const words = text.match(/[a-z]{2,}/giu)?.length ?? 0
  return lang === 'zh' ? han >= 2 && han >= words : words >= 2 && words > han
}

// Only these exact production instructions were prepended by the app. They
// are framing directions, never a second translation of the character.
const portraitLead = {
  zh: '单人定妆照，画面中只出现一次该角色。',
  en: 'Single-character studio portrait. The character appears only once in the frame. ',
}
const studioBackdrop = { zh: '纯灰色背景。', en: 'Solid neutral gray background. ' }
const filmLead = {
  zh: '单幅真人电影剧照，画面中只出现一次该角色。',
  en: 'A single live-action film still. The character appears only once in the frame. ',
}
const portraitLeads = [
  portraitLead.zh + studioBackdrop.zh, portraitLead.en + studioBackdrop.en.trimEnd(),
  portraitLead.zh, portraitLead.en.trimEnd(),
  filmLead.zh, filmLead.en.trimEnd(),
  '单人正面全身形象照，人物从头到脚完整入画。',
]

function splitPortraitLead(text: string) {
  const start = text.trimStart()
  const lead = portraitLeads.find(value => start.startsWith(value))
  if (!lead) return
  const body = start.slice(lead.length).trimStart()
  const language: DramaPromptLanguage = /^[A-Z]/u.test(lead) ? 'en' : 'zh'
  return { body, language, lead, prefix: text.slice(0, text.length - body.length) }
}

function portraitBodyLanguage(body: string): DramaPromptLanguage | undefined {
  // A Chinese sign inside an English portrait should not select Chinese framing.
  // An entirely quoted English subject, however, still has a language of its own.
  const prose = /\p{Script=Han}/u.test(body) ? maskLiterals(body) : body
  if (!/\p{Script=Han}/u.test(prose) && hasProse(prose, 'en')) return 'en'
  if (hasProse(prose, 'zh') && !/[a-z]{2}/iu.test(prose)) return 'zh'
}

/** Read a known built-in base portrait. Parsing, source files and receipts stay verbatim. */
export function builtinPortraitText(asset: DramaAsset, text: string, writer = asset.writingProfile ?? asset.importedWritingProfile): string {
  if (asset.category !== 'character' || asset.dependencies.length || writer?.mode !== 'builtin') return text
  const previous = splitPortraitLead(text)
  if (!previous || previous.language !== 'zh' || portraitBodyLanguage(previous.body) !== 'en') return text
  if (inspectDramaPromptText(text).kind !== 'single') return text
  const replacement = previous.lead === filmLead.zh ? filmLead.en :
    previous.lead === portraitLead.zh ? portraitLead.en :
    previous.lead === portraitLead.zh + studioBackdrop.zh ? portraitLead.en + studioBackdrop.en : undefined
  if (!replacement) return text
  const start = text.length - text.trimStart().length
  const after = text.slice(start + previous.lead.length)
  return text.slice(0, start) + (/^\s/u.test(after) ? replacement.trimEnd() : replacement) + after
}

/** The regular portrait writer has its own single frame. Dedicated turnaround jobs do not pass here. */
export function portraitSubject(text: string) {
  const body = (splitPortraitLead(text)?.body ?? text).trim()
  const layout = /(?:三视图|多视图|多角度视图|三面图|转面图|九宫格|四宫格|拼图|turnaround|three[- ]view|multi[- ]view|contact sheet|[234]×[234]|FACE (?:FRONT|SIDE)|BODY FRONT|正侧背)/iu
  if (!layout.test(body)) return body
  return body.replace(/【(?:左侧|右侧|中间)】/gu, '。')
    .split(/[。；;，,\n]+/u).map(s => s.trim()).filter(s => s && !layout.test(s) && !/^(?:正面脸部特[写像]|侧面全身像|从左到右排列)/u.test(s))
    .join(/\p{Script=Han}/u.test(body) ? '。' : ', ')
}

export function portraitPromptParts(text: string, language?: DramaPromptLanguage) {
  const previous = splitPortraitLead(text)
  const body = (previous?.body ?? text).trim()
  const lang = language ?? portraitBodyLanguage(body) ?? previous?.language ?? 'zh'
  const supplied = /(?:白|黑|灰)色?(?:纯色)?背景|(?:纯?[白黑灰]底)|背景(?:为|是|使用|采用)?纯?[白黑灰]|\b(?:gr[ae]y|white|black) (?:studio )?(?:background|backdrop)\b/iu.test(body)
  return { form: portraitLead[lang] + (supplied ? '' : studioBackdrop[lang]), body }
}

const literalLead = /(?:写着|写有|印着|印有|刻着|刻有|文字(?:为|是|如下)|字样(?:为|是|如下)|(?:label|sign|caption|screen|inscription|poster|billboard)\s+(?:reads?|says?|shows?|displays?)|(?:text|caption)\s+(?:is|reads|as follows))[\s:：。.!！]*$/iu
const visibleCopy = /(?:路牌|招牌|标牌|门牌|标签|标语|字幕|字样|题字|铭牌|印字|屏幕文字|\b(?:sign|label|caption|billboard|lettering|inscription|signage)\b)/iu
function hasLanguageBody(text: string, language: DramaPromptLanguage) {
  return hasProse(text, language) || (language === 'zh' ? /^\s*\p{Script=Han}[。！？]?\s*$/u : /^\s*[a-z][a-z0-9-]*[.!?]?\s*$/iu).test(text)
}

function shortParallelBlocks(lines: string[]) {
  if (lines.length !== 2) return false
  const chinese = lines.find(line => /^[\p{Script=Han}、，\s]+[。！？]?$/u.test(line))
  const english = lines.find(line => /^[a-z][a-z ,-]+[.!?]?$/iu.test(line))
  if (!chinese || !english || literalLead.test(chinese) || visibleCopy.test(chinese)) return false
  const words = english.match(/[a-z]+/giu) ?? []
  const characters = chinese.match(/\p{Script=Han}/gu)?.length ?? 0
  // Look for two comparable descriptions. A name, camera setting or brief addendum to a longer scene is common.
  return words.length >= 2 && words.length <= 14 && characters >= 2 && characters <= words.length * 3 &&
    words.some(word => /^[a-z]{2,}$/u.test(word)) && !/^(?:add|avoid|use|make|keep|include|no|do not|without)\b/iu.test(english)
}

function unlabelledBlocks(masked: string) {
  const lines = masked.split(/\r?\n|(?<=[。！？.!?])[ \t]+(?=[\p{Script=Han}a-z])|(?<=[。！？])(?=[a-z]{2})/iu)
    .map(line => line.trim()).filter(Boolean)
  // Different sections can legitimately use different languages within one deliverable.
  if (lines.some(line => promptField.test(cleanLabel(line.split(/[：:]/u, 1)[0])))) return false
  const zh = (line: string) => (line.match(/\p{Script=Han}/gu)?.length ?? 0) >= 18 && hasProse(line, 'zh')
  const en = (line: string) => (line.match(/\b[a-z]+\b/giu)?.length ?? 0) >= 14 &&
    /\b(?:the|with|through|beside|beneath|under|against|behind|between|from|over|across|while|into|wearing)\b/iu.test(line) && hasProse(line, 'en')
  return lines.some(zh) && lines.some(en) || shortParallelBlocks(lines)
}

// Imported writers sometimes deliver two complete descriptions separated only by a blank line.
// Keep single sentences, bilingual signs, separate prompt fields and mixed instructions on the review path.
function unlabelledParagraphPair(text: string): Extract<DramaPromptText, { kind: 'pair' }> | undefined {
  const paragraphs = text.trim().split(/\r?\n(?:[ \t]*\r?\n)+/u)
  if (paragraphs.length !== 2) return
  const parts = paragraphs.map(raw => ({ raw: raw.trim(), body: maskLiterals(raw).trim() }))
  const chinese = parts.find(({ body }) => (body.match(/\p{Script=Han}/gu)?.length ?? 0) >= 18 && hasProse(body, 'zh')
    && (body.match(/[。！？]+/gu)?.length ?? 0) >= 2)
  const english = parts.find(({ body }) => !/\p{Script=Han}/u.test(body) && (body.match(/\b[a-z]+\b/giu)?.length ?? 0) >= 14
    && (body.match(/[.!?]+(?=\s|$)/gu)?.length ?? 0) >= 2)
  if (!chinese || !english || visibleCopy.test(chinese.body) || parts.some(({ body }) => literalLead.test(body)
    || body.split(/\r?\n/u).some(line => promptField.test(cleanLabel(line.split(/[：:]/u, 1)[0]))))) return
  if (/^(?:add|avoid|use|make|keep|include|exclude|do not|without|note|instructions?|settings?|negative prompt)\b/iu.test(english.body)
    || /^(?:补充|附注|另加|注意|避免|负向|反向)/u.test(chinese.body)) return
  return { kind: 'pair', zh: chinese.raw, en: english.raw }
}

function inspectPromptBody(text: string, portraitPrefix?: string): DramaPromptText {
  const masked = maskLiterals(text)
  const found = markers(masked)
  const single = { kind: 'single' as const, text }
  const ambiguous = { kind: 'ambiguous' as const, text }
  if (!found.length) {
    if (unlabelledBlocks(masked)) return ambiguous
    // A short description in one language can accompany a longer version.
    // Keep prior safeguards when both are present outside the framing line.
    if (portraitPrefix && /\p{Script=Han}/u.test(masked) && /[a-z]{2}/iu.test(masked) &&
      unlabelledBlocks(portraitPrefix + masked)) return ambiguous
    return single
  }
  const parts = { en: [] as { body: string; field?: string }[], zh: [] as { body: string; field?: string }[] }
  const first = found[0]
  const before = masked.slice(0, first.start).trim()
  const other = first.language === 'en' ? 'zh' : 'en'
  if (before) {
    if (literalLead.test(before)) return single
    const after = masked.slice(first.end, found[1]?.start)
    if (!hasLanguageBody(before, other) || !hasLanguageBody(after, first.language)) {
      return found.some(m => m.language === other) ? ambiguous : single
    }
    // Lettering beside a sign can look like a language label, especially without a sentence boundary.
    const inlineContinuation = /[^。！？.!?；;\s][ \t]+$/u.test(masked.slice(0, first.start))
    if (visibleCopy.test(before) && (inlineContinuation || after.trim().length <= 20)) return ambiguous
    parts[other].push({ body: text.slice(0, first.start).trim() })
  }
  if (!before && !found.some(m => m.language === other)) {
    if (portraitPrefix && found.filter(marker => !marker.field).length > 1) return ambiguous
    return unlabelledBlocks(masked.slice(first.end)) ? ambiguous : single
  }
  for (const [index, marker] of found.entries()) {
    const body = text.slice(marker.end, found[index + 1]?.start).trim()
    if (!body) return ambiguous
    parts[marker.language].push({ body, field: marker.field })
  }
  const compound = parts.en.length > 1 || parts.zh.length > 1
  if (compound || (parts.en[0].field && parts.zh[0].field)) {
    const fieldKind = (field?: string) => !field ? '' : /negative|负|反向/iu.test(field) ? 'negative'
      : /edit|编辑/iu.test(field) ? 'edit' : 'positive'
    const fields = (lang: DramaPromptLanguage) => parts[lang].map(part => fieldKind(part.field)).sort()
    const en = fields('en'), zh = fields('zh')
    if (en.includes('') || en.length !== new Set(en).size || en.join() !== zh.join()) return ambiguous
  }
  const join = (lang: DramaPromptLanguage) => parts[lang].map(({body, field}) => compound ? field + ':\n' + body : body).join('\n\n')
  return { kind: 'pair', en: join('en'), zh: join('zh') }
}

function inspectWithPortraitLead(text: string, inspect: (body: string, prefix?: string) => DramaPromptText): DramaPromptText {
  const parts = splitPortraitLead(text)
  if (!parts) return inspect(text)
  const parsed = inspect(parts.body, parts.prefix)
  if (parsed.kind !== 'pair') return { kind: parsed.kind, text }
  // Keep each labelled language a contiguous span for single-card edits.
  // A framing line outside both headings belongs to neither translation.
  const { prefix, language } = parts
  return parts.body.startsWith(parsed[language]) ? { ...parsed, [language]: prefix + parsed[language] } : parsed
}

/** Raw prompt text is the only persisted source, including on older or hand-edited asset cards. */
export function inspectDramaPromptText(text: string): DramaPromptText {
  return inspectWithPortraitLead(text, inspectPromptBody)
}

/** Inspection can show parallel paragraphs. Only explicit version boundaries authorize sending one. */
export function dramaPromptReadingVersions(versions: DramaPromptText): DramaPromptText {
  if (versions.kind === 'pair' || !versions.text.includes('\n') || markers(maskLiterals(versions.text)).length) return versions
  const inferred = inspectWithPortraitLead(versions.text, body => unlabelledParagraphPair(body) ?? versions)
  return inferred.kind === 'pair' ? inferred : versions
}

export function resolveDramaPromptText(text: string, language: DramaPromptLanguage): string {
  const parsed = inspectDramaPromptText(text)
  if (parsed.kind === 'ambiguous') throw new Error('提示词的中英文版本边界不清。请在资产详情的“编辑用词”中给两版分别加上“中文：”和“English:”，或只保留要发送的正文。')
  return parsed.kind === 'pair' ? parsed[language] : parsed.text
}
