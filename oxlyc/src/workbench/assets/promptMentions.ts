// @ 内联引用的「持久化格式 + 发送投影」单源(规范 §4 R6 / §6)。纯函数,与 Tiptap UI 解耦、可单测。
//
// 持久化格式:prompt 字符串里内联标记 `@[asset:<encodeURIComponent(url)>]`(encode 保证内部无 `]`,可安全正则解析)。
//   - 纯文字 prompt 不含标记 → 一切照旧(向后兼容,投影是 no-op)。
//   - 这一格式存进 node.prompt;Tiptap 加载时解析回 chip,编辑时序列化回标记。
//
// 最终投影(R6 单一真相源,最易漂移):每种媒体的有序数组既产出 prompt 文本
// (chip→@imageN/@videoN/@audioN)，又是对应结构化参考数组的顺序。

import { decodePromptMentionUrl, parseDramaCardReference } from '../../../electron/shared/drama/cardReference'
import { repeatedAssetCaption, videoAssetReferenceRange } from '../../../electron/shared/assetReferenceName'

const MENTION_RE = /@\[asset:([^\]]+)\]/g

/** 把一个素材 url 编码成 prompt 里的内联标记。 */
export function encodeMention(url: string): string {
  return `@[asset:${encodeURIComponent(url)}]`
}

export type PromptSegment = { type: 'text'; value: string } | { type: 'mention'; url: string; cardName?: string; referenceCaption?: string }
export type PromptMentionKind = 'image' | 'video' | 'audio'
/**
 * @ 提及的**显示标签**（按媒体种类），如 `{ image: '图', audio: '音频' }`。
 *
 * 缺省沿用英文 kind（@imageN / @videoN / @audioN）——既有行为不变。部分渠道（6home）**校验**
 * 提示词里的 @ 引用并只认它自己的写法（@图N / @音频N），标签对不上会被上游直接拒；这类渠道
 * 由**档案**声明 mentionLabels，投影层按档案取用（见 ModelArchetype.mentionLabels）。
 */
export type PromptMentionLabels = Partial<Record<PromptMentionKind, string>>
export type PromptMentionReference = {
  url: string
  kind: PromptMentionKind
  index: number
  /**
   * 档案声明的措辞前缀（6home：图 / 音频）。**缺省 = 用通用 i18n 措辞**（图片N / Image N），
   * 其余档案一个字的显示都不变。有档案措辞时，文本框里的 chip 与真正发出去的 @图N 同形。
   */
  label?: string
}

/** 把含标记的 prompt 解析成「文字 / 引用」段(供 Tiptap 渲染成 文本 + chip)。 */
export function parsePromptSegments(prompt: string, groupCardCaptions = false): PromptSegment[] {
  const segments: PromptSegment[] = []
  const section = groupCardCaptions ? videoAssetReferenceRange(prompt) : undefined
  let lastIndex = 0
  const re = new RegExp(MENTION_RE.source, 'g')
  let match: RegExpExecArray | null
  while ((match = re.exec(prompt)) !== null) {
    if (match.index > lastIndex) segments.push({ type: 'text', value: prompt.slice(lastIndex, match.index) })
    const url = decodePromptMentionUrl(match[1])
    const card = groupCardCaptions && parseDramaCardReference(url)
    let referenceCaption = ''
    if (card) {
      const inList = section ? match.index >= section.start && match.index < section.end
        : /^[ \t]*(?:[-*][ \t]+)?$/.test(prompt.slice(prompt.lastIndexOf('\n', match.index - 1) + 1, match.index))
      if (inList) referenceCaption = repeatedAssetCaption(prompt.slice(re.lastIndex), card.name)
    }
    segments.push({ type: 'mention', url, ...(card && { cardName: card.name }), ...(referenceCaption && { referenceCaption }) })
    re.lastIndex += referenceCaption.length
    lastIndex = re.lastIndex
  }
  if (lastIndex < prompt.length) segments.push({ type: 'text', value: prompt.slice(lastIndex) })
  return segments
}

/** prompt 里是否含 @ 引用标记。 */
export function hasMentions(prompt: string): boolean {
  return new RegExp(MENTION_RE.source).test(prompt)
}

/**
 * 最终投影(R6):把 prompt 里的 `@[asset:url]` 标记替换成 `@imageN`,
 * N = 该 url 在 orderedImageUrls(有序图片参考数组,= 发送的 reference_image 顺序)里的位置 +1。
 * 数组里找不到(对应 tile 已删)→ 标记移除(连带清理多余空格)。无标记时原样返回(no-op,向后兼容)。
 */
function mentionReferences(
  orderedImageUrls: readonly string[],
  orderedVideoUrls: readonly string[] = [],
  orderedAudioUrls: readonly string[] = [],
): PromptMentionReference[] {
  return [
    ...orderedImageUrls.map((url, index) => ({ url, kind: 'image' as const, index: index + 1 })),
    ...orderedVideoUrls.map((url, index) => ({ url, kind: 'video' as const, index: index + 1 })),
    ...orderedAudioUrls.map((url, index) => ({ url, kind: 'audio' as const, index: index + 1 })),
  ]
}

function normalizeMentionReferences(
  references: readonly PromptMentionReference[] | readonly string[],
): PromptMentionReference[] {
  return references.map((reference, index) => typeof reference === 'string'
    ? { url: reference, kind: 'image', index: index + 1 }
    : reference)
}

function projectPromptMentions(
  prompt: string,
  references: readonly PromptMentionReference[] | readonly string[],
  preserveWhitespace = false,
  labels?: PromptMentionLabels,
  displayCardNames = false,
): string {
  if (!prompt) return prompt
  const normalized = normalizeMentionReferences(references)
  const replaced = parsePromptSegments(prompt, displayCardNames).map(segment => {
    if (segment.type === 'text') return segment.value
    if (segment.cardName) return '@' + segment.cardName.replace(/^@/, '')
    const reference = normalized.find((candidate) => candidate.url === segment.url)
    // 措辞优先级：档案 labels → 单条参考自带的档案措辞 → 通用 kind。前两者都缺省时
    // 沿用英文 kind（@imageN），其余档案行为一字不变。
    return reference ? `@${labels?.[reference.kind] ?? reference.label ?? reference.kind}${reference.index}` : ''
  }).join('')
  return preserveWhitespace ? replaced : collapsePromptWhitespace(replaced)
}

/** 发给模型前的最终 Prompt：严格按实际参考图数组顺序转成 @imageN（标签可按档案覆盖）。 */
export function projectPromptForSend(
  prompt: string,
  orderedImageUrls: string[],
  orderedVideoUrls: string[] = [],
  orderedAudioUrls: string[] = [],
  labels?: PromptMentionLabels,
  preserveWhitespace = false,
): string {
  return projectPromptMentions(prompt, mentionReferences(orderedImageUrls, orderedVideoUrls, orderedAudioUrls), preserveWhitespace, labels)
}

/** 纯文本预览显示资产卡名称，媒体引用按当前参考顺序编号。 */
export function projectPromptForDisplay(
  prompt: string,
  references: readonly PromptMentionReference[] | readonly string[],
  preserveWhitespace = false,
  labels?: PromptMentionLabels,
): string {
  return projectPromptMentions(prompt, references, preserveWhitespace, labels, true)
}

// 删标记后清理多余空格/标点前空白(「 @image1  走」→「@image1 走」)。最终投影与
// removeMention 同源调用(对抗评审 must-fix:别两处各清各的导致行为漂移)。
export function collapsePromptWhitespace(text: string): string {
  return text.replace(/[ \t]{2,}/g, ' ').replace(/\s+([，。、,.!?])/g, '$1').trim()
}

/** Strip only the requested tokens. Keep the source draft and formatting intact. */
export function withoutMentionUrls(prompt: string, urls: ReadonlySet<string>): string {
  return urls.size ? prompt.replace(MENTION_RE, (marker, payload: string) =>
    urls.has(decodePromptMentionUrl(payload)) ? '' : marker) : prompt
}

/** Removing a tile also clears raw URLs from older drafts. */
export function removeMention(prompt: string, url: string): string {
  if (!prompt) return prompt
  const next = withoutMentionUrls(prompt, new Set([url]))
  return next === prompt ? prompt : collapsePromptWhitespace(next)
}
