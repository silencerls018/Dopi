import { dramaPromptReadingVersions, inspectDramaPromptText } from '../shared/drama/promptLanguage'
import { inspectDramaCardPrompt } from '../shared/drama/statePromptText'
import type { DramaAsset } from '../shared/drama/model'

type Slot = 'zh' | 'en' | 'original'
type Span = { text: string; start: number }

export function findPromptCards(active: DramaAsset[], assetId: unknown, assetName: unknown) {
  if ((assetId === undefined) === (assetName === undefined)) throw new Error('请用 assetId 或 assetName 指定一张卡片')
  if (assetId !== undefined) {
    if (typeof assetId !== 'string' || !assetId.trim()) throw new Error('assetId 需要现有资产卡的真实 ID')
    return active.filter(asset => asset.id === assetId)
  }
  if (typeof assetName !== 'string' || !assetName.trim()) throw new Error('assetName 需要用户指定的资产名称')
  const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  const name = normalize(assetName.trim())
  return active.filter(asset => [asset.name, asset.canonicalName, asset.sourceName].some(value => value && normalize(value).includes(name)))
}

/** Replace positive text only at certain, non-overlapping offsets in the original. */
export function cardPromptSpans(text: string): Partial<Record<Slot, Span>> {
  const card = inspectDramaCardPrompt(text)
  if (card.issue) return {}
  const versions = dramaPromptReadingVersions(card.versions)
  if (versions.kind === 'ambiguous') return {}
  if (versions.kind === 'single') return { original: { start: 0, text: card.prompt } }
  const spans: Partial<Record<Slot, Span>> = {}
  for (const lang of ['zh', 'en'] as const) {
    const body = versions[lang]
    const start = card.prompt.indexOf(body)
    if (start < 0 || start !== card.prompt.lastIndexOf(body)) return {}
    const positive = inspectDramaCardPrompt(body)
    if (positive.issue || !positive.prompt.trim()) return {}
    spans[lang] = { start, text: positive.prompt }
  }
  const [first, second] = [spans.zh!, spans.en!].sort((a, b) => a.start - b.start)
  return first.start + first.text.length > second.start ? {} : spans
}

export function editCardPrompt(source: string, value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('edits 需要本次要改的语言与正向提示词')
  const spans = cardPromptSpans(source)
  const entries = Object.entries(value)
  if (!entries.length) throw new Error('请提供至少一版要修改的正向提示词')
  const replacements = entries.map(([key, text]) => {
    const span = Object.hasOwn(spans, key) && spans[key as Slot]
    if (!span || typeof text !== 'string' || !text.trim()) throw new Error('只可提交 read_card 的 editable 中列出的语言和非空正文')
    const body = text.trim()
    const content = inspectDramaCardPrompt(body)
    if (content.hasNegative || content.issue || dramaPromptReadingVersions(inspectDramaPromptText(body)).kind !== 'single')
      throw new Error('每个 edits 字段只填写该版正向提示词正文，原有其他版本和负向提示词由宿主保留')
    return { ...span, body }
  })
  let prompt = source
  for (const { start, text, body } of replacements.sort((a, b) => b.start - a.start)) {
    prompt = prompt.slice(0, start) + body + prompt.slice(start + text.length)
  }
  return prompt
}
