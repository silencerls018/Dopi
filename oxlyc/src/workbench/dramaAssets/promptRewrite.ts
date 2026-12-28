import { promptChangeForCard, type WritingRules } from '../../../electron/shared/drama/assetPromptReview'
export { promptChangeForCard, type WritingRules } from '../../../electron/shared/drama/assetPromptReview'
import { assetReviewPrompt, assetWritingInput, poolNames, prepareAssetPrompt, type PromptChange } from '../../../electron/shared/drama/assetWriting'
export { assetWritingInput, poolNames, type PromptChange } from '../../../electron/shared/drama/assetWriting'
import { bundledDramaSkillId, miniMaxAssetWriterThread } from '../../../electron/shared/dramaSkill'
import { isVisualWriter, visualSubjectRule, visualWritingRule, type DramaVisualProfile } from '../../../electron/shared/drama/visualProfile'
import { updateLegacyPromptCopies } from '../../../electron/shared/drama/legacyPromptCopies'
import { authoredCharacterRule, basicPortraitRule, characterIdentityRule, imageContextRule } from '../../../electron/shared/drama/productionRules'
import { isWardrobeEdit } from '../../../electron/shared/drama/wardrobeEdit'
import type { CanvasAssistantAttachment } from '../../../electron/shared/canvasAttachments'
import { getDesktopBridge } from '../../desktop/bridge'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { canvasToolReply } from '../generationCanvas/agent/canvasToolReply'
import type { DramaAsset, DramaLibrary } from './model'
import { activeProfile, catalogPrompt } from './originalBreakdown'
import type { PromptProfile, RawProject } from './originalBreakdownMerge'
import { resolveDramaPromptSelection } from './promptSkillSelection'
import { requestSkillWorkDraft } from './skillAssistant'
import { canvasExecutionChoice, resolveDirectExecution, type DramaExecutionSelection } from './dramaExecutionSelection'
import { readWritingSkillFiles } from './writingSkillReader'
import type { DramaReferenceOverrides } from './generationReferences'
import { dramaHeadingLanguage, inspectDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { selectDramaPromptText } from './imagePromptSelection'
import { cleanWritingFields, writingReportStarts } from '../../../electron/shared/drama/writingReport'
import { importedPromptProfile, isUserPromptTemplate, templateSource } from '../../../electron/shared/drama/importedPromptProfile'
import { studioKey } from '../../../electron/shared/drama/studioPrompt'

export type DramaImageTarget = {
  modelKey: string; vendor?: string; label?: string; parameters?: Record<string, unknown>
}


function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function child(value: unknown, key: string) {
  const parent = object(value)
  return Object.prototype.hasOwnProperty.call(parent, key) ? object(parent[key]) : {}
}

export function sourceWritingProfile(raw: RawProject | undefined, asset: DramaAsset): PromptProfile | undefined {
  return asset.writingProfile ?? asset.importedWritingProfile ??
    importedPromptProfile(raw?.meta, poolNames[asset.category], asset.canonicalName)
}

export function parsePromptChanges(reply: string, assets: DramaAsset[], forImage = false,
  language = forImage ? 'en' as DramaPromptLanguage : undefined, profile?: PromptProfile): PromptChange[] {
  const text = reply.trim()
  // Writing skills may surround their one JSON deliverable with a review and handoff notes.
  const fences = [...text.matchAll(/^[ \t]*```([^\r\n]*)\r?$/gm)]
  const [opening, closing] = fences
  let body: string
  if (fences.length === 2 && /^(?:json)?$/i.test(opening[1].trim()) && !closing[1].trim()) {
    body = text.slice(opening.index + opening[0].length, closing.index)
    if (/[{}`]/.test(text.slice(0, opening.index) + text.slice(closing.index + closing[0].length))) {
      throw new Error('写词回复包含多段结构化内容，无法确定成品。')
    }
  } else {
    // Some connections wrap a bare payload in backticks on the same line.
    body = text.replace(/^```(?:json)?\s*([\s\S]*)\s*```$/i, '$1')
    if (body === text && !fences.length) {
      const first = text.indexOf('{'), last = text.lastIndexOf('}')
      const notes = text.slice(0, first) + text.slice(last + 1)
      if (first >= 0 && last > first && !/[{}]/.test(notes)) body = text.slice(first, last + 1)
    }
  }
  let parsed: unknown
  try { parsed = JSON.parse(body) }
  catch { throw new Error('写词助手返回的旧版资产清单不完整，无法提取成品提示词。') }
  const rows = object(parsed).assets
  if (!Array.isArray(rows) || rows.length !== assets.length) throw new Error('写词结果与所选资产数量不符，请重试本批。')
  const byId = new Map(rows.map(value => { const row = object(value); return [row.id, row] }))
  return assets.map(asset => {
    const row = byId.get(asset.id)
    if (!row) throw new Error('写词结果的资产 ID 不匹配：' + asset.name)
    return promptChangeFromRow(asset, row, forImage, language, false, profile)
  })
}

function promptChangeFromRow(asset: DramaAsset, row: Record<string, unknown>, forImage: boolean,
  language?: DramaPromptLanguage, localized = false, profile?: PromptProfile): PromptChange {
  const { editPrompt: edit, ...raw } = cleanWritingFields({
    prompt: typeof row.prompt === 'string' ? row.prompt : '',
    negativePrompt: typeof row.negativePrompt === 'string' ? row.negativePrompt : undefined,
    editPrompt: asset.dependencies.length && typeof row.editPrompt === 'string' ? row.editPrompt : undefined,
  }, asset.name)
  // A serialized tool call is not an executed read or a usable image prompt.
  for (const field of [raw.prompt, edit, raw.negativePrompt]) {
    if (field && canvasToolReply(field).text !== field) {
      throw new Error('写词模型返回了未执行的工具请求，未交付成品提示词。请重试写词。')
    }
  }
  const versions = language && !localized ? inspectDramaPromptText(raw.prompt) : undefined
  const prompt = language && versions && versions.kind !== 'single' ? selectDramaPromptText(raw.prompt, language, asset.name) : raw.prompt
  const provenance = language && (localized || versions?.kind === 'pair') ? { promptLanguage: language } : {}
  // Only the old JSON envelope can contain a second field.
  const negative = language && raw.negativePrompt ? selectDramaPromptText(raw.negativePrompt, language, asset.name) : raw.negativePrompt
  const editPrompt = language && edit ? selectDramaPromptText(edit, language, asset.name) : edit
  if (!forImage) return assetReviewPrompt(asset, { prompt, negativePrompt: negative, editPrompt, ...provenance }, profile)
  return { asset, ...provenance, prompt, ...(negative && { negativePrompt: negative }),
    ...(isWardrobeEdit(asset) ? { editPrompt: editPrompt || prompt } : editPrompt && { editPrompt }) }
}

const writingSections = {
  prompt: ['final prompt', 'positive prompt', 'prompt', '最终提示词', '正向提示词', '成品提示词', '提示词正文', '提示词'],
  editPrompt: ['edit prompt', 'reference image edit prompt', '编辑提示词', '编辑指令', '参考图编辑提示词', '参考图编辑指令'],
  notes: ['creative meeting', 'modules', '模块要点', '模块产出', '创作会议', '创作会议要点', '会议记录', '自检', '交付说明', '备注', 'notes', '示例', 'example'],
}
type WritingSection = keyof typeof writingSections
const sectionDivider = /^\s*(?:={3,}|-{3,}|\*{3,})\s*$/
const sectionNames = new Map(Object.entries(writingSections).flatMap(([key, labels]) =>
  labels.map(label => [label, key as WritingSection] as const)))

function writingHeading(line: string) {
  const heading = line.trim().replace(/^#{1,6}\s+/, '').replace(/^(?:\d+|[一二三四五六七八九十]+)[.、)）]\s*/u, '')
  const match = /^(?:\*\*|__|【)?([^:*：_】]+?)(?:\*\*|__|】)?(?:\s*[：:]\s*(?:\*\*|__)?\s*(.*)|\s*)$/.exec(heading)
  if (!match) return
  const label = match[1].trim().toLowerCase()
  const language = dramaHeadingLanguage(label)
  const base = language ? label.replace(/\s*[(（][^()（）]+[)）]$/u, '').trim() : label
  let section: WritingSection | 'language' | 'continuation' | undefined = sectionNames.get(base)
  if (!section && language) {
    section = base !== label ? 'continuation' : /edit|编辑/u.test(base) ? 'editPrompt'
      : /prompt|提示词/u.test(base) ? 'prompt' : 'language'
  }
  if (section) return { section, language, inline: match[2] || '' }
}

function stateHeading(line: string, states: DramaAsset['states']) {
  const raw = line.trim()
  const heading = raw.replace(/^#{1,6}\s+/u, '')
  const wrapped = /^(?:\*\*(.+)\*\*|__(.+)__)$/u.exec(heading)
  const match = /^(?:状态\s*([一二三四五六七八九十百零〇两\d]+)?|state\s*(\d+)?)\s*[:：]\s*(.+)$/iu.exec(wrapped?.[1] ?? wrapped?.[2] ?? heading)
  if (!match || !(match[1] || match[2] || wrapped || raw !== heading)) return
  const label = match[3].trim()
  const scoped = /^(.+?)\s*[（(]([^()（）]+)[）)]$/u.exec(label)
  return scoped && states.some(state => state.label === scoped[1] && scoped[2].split(/[,，、\s]+/u).every(scene => state.scenes.includes(scene)))
    ? scoped[1] : label
}

/** A local request owns one asset, so ordinary writing never needs a model-authored ID. */
export function parseSingleAssetWriting(reply: string, asset: DramaAsset, forImage = false,
  language = forImage ? 'en' as DramaPromptLanguage : undefined, profile?: PromptProfile): PromptChange {
  const text = reply.trim()
  if (!text) throw new Error('写词助手未返回内容：' + asset.name)
  // Previously released writers can still send their ID-bearing envelope, including truncated ones.
  const opening = text.indexOf('{')
  const candidate = opening < 0 ? '' : text.slice(opening)
  if (/"scene_index"\s*:/.test(candidate) && /"source_check"\s*:/.test(candidate)) {
    throw new Error('收到的是场次工作稿，请重新提交此项资产的成品提示词：' + asset.name)
  }
  if (/^\{\s*"assets"\s*:/.test(candidate)) {
    const end = candidate.lastIndexOf('}')
    let value: unknown
    try { value = JSON.parse(candidate.slice(0, end + 1)) }
    catch { return parsePromptChanges(text, [asset], forImage, language, profile)[0] }
    const rows = object(value).assets
    if (Array.isArray(rows) && (!rows.length || rows.some(row => 'prompt' in object(row) || 'id' in object(row)))) {
      return parsePromptChanges(text, [asset], forImage, language, profile)[0]
    }
  }

  const newline = reply.includes('\r\n') ? '\r\n' : '\n'
  const sections = () => ({ preamble: [] as string[], seen: new Set<WritingSection>(),
    blocks: new Map<WritingSection, { language?: DramaPromptLanguage; lines: string[] }[]>() })
  const unscoped = sections()
  const byState = new Map<string, ReturnType<typeof sections>>()
  let delivery = unscoped
  let body = delivery.preamble
  let current: WritingSection | 'preamble' = 'preamble'
  let fence: string | undefined
  let hasFence = false
  let groupLanguage: DramaPromptLanguage | undefined
  const lines = text.split(/\r?\n/)
  const reports = writingReportStarts(lines)
  for (const [index, line] of lines.entries()) {
    const marker = /^\s*```([\w+-]*)\s*$/.exec(line)
    if (marker) {
      hasFence = true
      if (fence !== undefined && marker[1]) throw new Error('写词回复的代码块未闭合：' + asset.name)
      fence = fence === undefined ? marker[1].toLowerCase() : undefined
      if (current !== 'notes' && fence && !['prompt', 'text', 'plaintext', 'txt', 'markdown', 'md', 'json'].includes(fence)) {
        throw new Error('写词助手返回了代码示例：' + asset.name)
      }
      continue
    }
    const state = stateHeading(line, asset.states)
    if (state) {
      if (byState.has(state)) throw new Error('写词回复包含重复的状态：' + state)
      delivery = sections()
      byState.set(state, delivery)
      current = 'preamble'
      groupLanguage = undefined
      body = delivery.preamble
      continue
    }
    if (reports.has(index)) {
      current = 'notes'
      continue
    }
    const heading = writingHeading(line)
    // Localized subsections stay in the corresponding text, including their original title.
    if (heading?.section === 'continuation') {
      const part = delivery.blocks.get('prompt')?.find(block => block.language === heading.language)
      if (part) {
        current = 'prompt'
        body = part.lines
      }
      if (current !== 'notes') body.push(line)
      continue
    }
    if (heading?.section === 'language') {
      // A language header immediately before FINAL PROMPT scopes the following field headings.
      const next = !heading.inline && lines.slice(index + 1).find(value => value.trim() && !/^[=\s`*-]+$/.test(value))
      if (next && writingHeading(next)?.section === 'prompt') groupLanguage = heading.language
      else if (current !== 'notes') body.push(line)
    } else if (heading) {
      current = heading.section
      if (current !== 'notes') {
        const blockLanguage = heading.language ?? groupLanguage
        const previous = delivery.blocks.get(current) ?? []
        if (previous.length && (!blockLanguage || previous.some(block => !block.language || block.language === blockLanguage))) {
          throw new Error('写词回复包含重复的成品段落：' + asset.name)
        }
        body = []
        delivery.blocks.set(current, [...previous, { language: blockLanguage, lines: body }])
      }
      delivery.seen.add(current)
      if (current !== 'notes' && heading.inline) body.push(heading.inline)
    } else if (current !== 'notes') body.push(line)
  }
  if (fence !== undefined) throw new Error('写词回复的代码块未闭合：' + asset.name)
  const read = ({ blocks, preamble, seen }: ReturnType<typeof sections>, state?: string) => {
    const content = (lines: string[]) => {
      // The bundled skill surrounds each section with divider lines. Keep internal paragraphs intact.
      const boundary = (line: string) => !line.trim() || (seen.size > 0 || reports.size > 0) && sectionDivider.test(line)
      let first = 0, last = lines.length
      while (first < last && boundary(lines[first])) first++
      while (last > first && boundary(lines[last - 1])) last--
      return lines.slice(first, last).join(newline)
    }
    const field = (key: 'prompt' | 'editPrompt') => {
      const parts = blocks.get(key) ?? []
      // One labelled section has no alternative and still supplies a usable original.
      if (parts.length <= 1) return content(parts[0]?.lines ?? [])
      if (language) return content(parts.find(part => part.language === language)!.lines)
      return parts.map(part => (part.language === 'en' ? 'English:' : '中文：') + newline + content(part.lines)).join(newline + newline)
    }
    const prompt = state || seen.has('prompt') || seen.has('notes') ? field('prompt') : !hasFence && !seen.size && !reports.size ? reply : content(preamble)
    if (!prompt.trim() || /^(?:我(?:将(?:先)?|会(?:先)?|先|来)(?:读取|检查|分析|整理|查看|编写|撰写)|正在(?:思考|分析|读取)(?:中|[。.！!…]|$)|I(?:'ll| will) (?:first |now )?(?:read|review|check|analy[sz]e|inspect)\b|(?:Error|错误)\s*[:：])/i.test(prompt.trimStart())) {
      throw new Error('写词助手未交付该资产的成品提示词：' + asset.name + (state ? ' · ' + state : ''))
    }
    if (prompt.trimStart().startsWith('{') && /"assets"\s*:/.test(prompt)) {
      let structured: unknown
      try { structured = JSON.parse(prompt) } catch { /* A model-specific prompt can mix notation and prose. */ }
      const rows = object(structured).assets
      if (Array.isArray(rows) && rows.some(row => 'prompt' in object(row) || 'id' in object(row))) {
        return parsePromptChanges(prompt, [asset], forImage, language, profile)[0]
      }
    }
    return promptChangeFromRow(asset, { prompt, editPrompt: field('editPrompt') || (asset.dependencies.length ? prompt : undefined) },
      forImage, language, blocks.get('prompt')?.length === 2, profile)
  }
  if (!byState.size) return read(unscoped)
  if (unscoped.blocks.size) throw new Error('写词回复包含未标明状态的成品段落：' + asset.name)
  const changes = [...byState].map(([label, scope]) => ({ label, change: read(scope, label) }))
  const statePrompts = changes.map(({ label, change: { asset: _asset, ...prompt } }) => ({ label, ...prompt }))
  return { ...changes[0].change, statePrompts }
}

type RewriteRequest = {
  libraryAssets?: readonly DramaAsset[]
  visualProfile?: DramaVisualProfile
  projectId: string; canvasId: string; preferences: CanvasAssistantPreferences; skillId?: string
  promptSkillId: string; title: string; assets: DramaAsset[]; previouslyCompleted?: number; signal: AbortSignal
  onBatch: (changes: PromptChange[], profile: PromptProfile) => void | Promise<void>; onStatus: (text: string) => void
  writing?: WritingRules; onRules?: (writing: WritingRules) => void | Promise<void>
  imageTarget?: DramaImageTarget; writingExecution?: DramaExecutionSelection
  imagePromptLanguage?: DramaPromptLanguage
  referenceOverrides?: DramaReferenceOverrides; outfitNotes?: Record<string, string>; outfitReferences?: DramaReferenceOverrides
}
export async function resolveWritingRules(input: Pick<RewriteRequest, 'projectId' | 'skillId' | 'promptSkillId' | 'writing'>): Promise<WritingRules> {
  const saved = input.writing
  const skillId = saved?.skillId || input.skillId || bundledDramaSkillId
  if (saved && isUserPromptTemplate(saved.profile) && saved.rules.trim())
    return { skillId, profile: saved.profile, rules: saved.rules, attachments: saved.attachments }
  const bridge = getDesktopBridge()?.dramaAssets
  if (!bridge) throw new Error('无法读取项目写词设置，请重开桌面端。')
  if (saved?.bound) return saved
  const selectedId = saved ? saved.promptSkillId : input.promptSkillId
  if (selectedId && (!saved || saved.profile.mode === 'external' && !isUserPromptTemplate(saved.profile))) {
    const bound = await bridge.bindWritingSkill(input.projectId, selectedId, saved?.profile.fingerprint)
    return { skillId, promptSkillId: selectedId, rules: '', bound,
      profile: { mode: 'external', source: bound.name, fingerprint: bound.fingerprint, promptSkillId: selectedId } }
  }
  if (saved?.rules.trim()) return saved
  const info = await bridge.skillInfo(input.projectId, skillId, !saved && !input.promptSkillId)
  const builtin = info.references.find(ref => ref.path.endsWith('/03-prompt-rules.md'))?.text
  if (saved) {
    if (saved.profile.mode !== 'builtin' || !builtin) throw new Error('分析稿缺少写词规则正文，请重新选择规则。')
    return { ...saved, rules: builtin }
  }
  const selected = await resolveDramaPromptSelection(info, '', input.promptSkillId, input.projectId)
  const profile = await activeProfile(selected.materials, selected.promptRules)
  const rules = selected.promptRules || builtin
  if (!rules?.trim()) throw new Error('提示词规则正文为空')
  return { skillId, promptSkillId: selected.promptSkillId, profile, rules, attachments: selected.materials.promptAttachments }
}

type WritingRequest = Pick<RewriteRequest, 'projectId' | 'canvasId' | 'preferences' | 'signal' | 'onStatus' | 'writingExecution'>
  & { expectedDoubaoAccount?: string; onReplyProgress?: (characters: number) => void }

export async function requestWriting(input: WritingRequest, writing: WritingRules | undefined, prompt: string, title = '编写资产图提示词') {
  const selection = input.writingExecution ?? canvasExecutionChoice(input.preferences)
  const execution = selection.kind === 'api' && !selection.id && input.preferences.mode === 'direct'
    ? await resolveDirectExecution(input.preferences) : selection
  input.signal.throwIfAborted()
  const attachments = writing?.attachments
  if (execution?.kind !== 'api') {
    if (execution?.kind === 'native' && (execution.agent === 'doubao' || execution.agent === 'doubaocli') && attachments?.length) {
      throw new Error('此写词 Skill 含参考图，请选择支持读图的写词助手或文本 API。')
    }
    // Outfit suggestions also use this function, but are independent of asset writing.
    const projectWriter = !!writing && execution.kind === 'native' && execution.agent === 'minimax'
    return requestSkillWorkDraft({ ...input, ...(projectWriter && { threadId: miniMaxAssetWriterThread }),
      skillId: writing?.skillId ?? '', writingSkillName: writing?.profile.source ?? title, boundSkill: writing?.bound,
      prompt, attachments, execution })
  }
  const api = getDesktopBridge()?.dramaAssets
  if (!api) throw new Error('请重新打开桌面端以读取写词连接。')
  const choice = (await api.listExecutionApis(input.projectId)).find(item => item.id === execution.id)
  input.signal.throwIfAborted()
  if (!choice?.available) throw new Error(choice?.reason || '所选写词 API 已不可用，请重新选择。')
  const send = async (message: string, images?: CanvasAssistantAttachment[]) => {
    input.signal.throwIfAborted()
    if (choice.source === 'catalog') {
      if (!choice.vendorKey || !choice.modelKey) throw new Error('所选写词 API 缺少模型信息，请重新选择。')
      return catalogPrompt(message, input.projectId, { vendor: choice.vendorKey, value: choice.modelKey, modelKey: choice.modelKey,
        modelAlias: choice.modelAlias, label: choice.label }, images, title, input.signal, !writing || !!writing.bound, input.onReplyProgress)
    }
    const requestId = crypto.randomUUID()
    const cancel = () => { void api.cancelWritingApi(input.projectId, requestId).catch(() => {}) }
    input.signal.addEventListener('abort', cancel, { once: true })
    try { return await api.writeWithApi(input.projectId, requestId, choice.id, message, images) }
    finally { input.signal.removeEventListener('abort', cancel) }
  }
  return writing?.bound ? readWritingSkillFiles({ projectId: input.projectId, skill: writing.bound, task: prompt, signal: input.signal, send })
    : send(prompt, attachments)
}

type AssetWritingContext = Pick<RewriteRequest, 'title' | 'libraryAssets' | 'visualProfile' | 'referenceOverrides' | 'outfitNotes' | 'outfitReferences' | 'imageTarget' | 'imagePromptLanguage'>

export async function writeSingleAssetPrompt(input: AssetWritingContext, asset: DramaAsset,
  writing: { rules: string; profile: PromptProfile; bound?: { name: string } },
  send: (prompt: string) => Promise<string>): Promise<PromptChange> {
  const card = assetWritingInput(asset, input.referenceOverrides, input.outfitNotes, input.outfitReferences, input.libraryAssets, input.visualProfile)
  if (input.imageTarget && card.wardrobeIssue) throw new Error('「' + asset.name + '」' + card.wardrobeIssue)
  const prompt = [
    '为下方这一项资产编写图片提示词。直接回复可以交给图片模型的成品，保留所选 Skill 要求的语言、段落、换行和模型专用语法。准备、会议与自检在内部完成。',
    '按所选 Skill 交付一份可直接用于出图的完整正文，原样保留成品的格式。资产卡旧词提供事实和身份参考。不输出思考过程、自检、字数统计、规则说明或未交付项。',
    imageContextRule,
    ...('visualDesign' in card ? [visualWritingRule] : []),
    ...(isVisualWriter(writing.profile) ? [visualSubjectRule] : []),
    ...(card.states.length > 1 ? [input.imageTarget
      ? `本次生图只写资产的「${card.states[0].label}」状态，交付完整的生图正文和适用的参考图编辑指令。`
      : '多项已登记状态确需各出一张图时，按资产资料中的状态顺序分别交付。每组用「状态一：状态名称」「状态二：状态名称」等标明原有名称，组内用 FINAL PROMPT 标明正文。第一组作为资产默认。'] : []),
    ...(input.imagePromptLanguage ? [`本次生图选择${input.imagePromptLanguage === 'zh' ? '中文' : '英文'}版本。若 Skill 或原文提供中英文两版，各段均交付所选版本。单语原词沿用原语言，保留模型参数和画面文字。`] : []),
    ...(asset.category === 'character' ? [writing.profile.mode === 'external' ? authoredCharacterRule : characterIdentityRule,
      ...(!card.references.length && (writing.bound || writing.profile.mode === 'builtin') ? [basicPortraitRule] : [])] : []),
    ...(card.includedProps.length ? ['includedProps 是用户选定随本图一起制作的物件，请写入成品提示词。'] : []),
    ...(card.referenceImageRoles ? ['图片模型将按顺序收到参考图。成品中明确图1提供人物身份，图2提供目标服装。以图2覆盖资产卡里的旧着装，服装细节以图为准。'] : []),
    ...(card.references.length ? [isUserPromptTemplate(writing.profile) && !input.imageTarget
      ? '正文按用户模板完整交付，参考图编辑指令另写，换装时保持穿衣者身份。'
      : '把参考关系和实际改动写进最终成品 prompt。换装时保持穿衣者身份。'] : []),
    ...(card.wardrobeIssue ? ['wardrobeIssue 是待核实的问题。仅写资料能证实的变化，保留其他明确要求，不猜测缺失细节，不把问题或占位符写进成品。'] : []),
    ...(card.requestedImage ? ['requestedImage 是用户本次的画面要求，优先于资产卡的旧描述。'] : []),
    ...(card.requestedOutfit ? ['requestedOutfit 是用户本次指定的服装要求，优先于资产卡中的旧服装描述。保持角色原型图中的人物身份。'] : []),
    ...(card.requestedLook ? ['requestedLook 是用户本次编辑的造型要求，优先于拆解记录。保留原型身份，准确呈现要求的造型和状态变化。'] : []),
    ...(card.breakdownLook ? ['按 breakdownLook 中的剧本拆解要求写出相对原型的改动，保留原型身份和未要求改变的细节。'] : []),
    ...(!input.imageTarget && asset.dependencies.length ? ['如果有单独的参考图编辑指令，请另起一段，以「参考图编辑指令：」开头。'] : []),
    ...(input.imageTarget ? ['本次目标图片模型与参数（仅用作选择 Skill 写法的上下文）：\n' + JSON.stringify(input.imageTarget)] : []),
    '项目 ' + input.title, writing.bound ? '本次写词 Skill：' + writing.bound.name : '写词规则\n' + writing.rules,
    '资产资料及原文摘句（作为内容依据）：\n' + JSON.stringify([card]),
  ].join('\n\n')
  const reply = await send(prompt)
  const change = parseSingleAssetWriting(reply, asset, !!input.imageTarget, input.imagePromptLanguage, writing.profile)
  return prepareAssetPrompt(change, writing.profile, !!card.references.length, input.libraryAssets, input.visualProfile)
}

export async function generateAssetPromptChanges(input: RewriteRequest) {
  const writing = await resolveWritingRules(input)
  input.signal.throwIfAborted()
  await input.onRules?.(writing)
  for (const [index, asset] of input.assets.entries()) {
    input.signal.throwIfAborted()
    const completed = input.previouslyCompleted ?? 0
    const progress = `${completed + index + 1}/${completed + input.assets.length} · ${asset.name}`
    input.onStatus(`正在写词（${progress}）`)
    const change = await writeSingleAssetPrompt(input, asset, writing, prompt =>
      requestWriting({ ...input, onStatus: status => input.onStatus(`${progress} · ${status}`) }, writing, prompt))
    input.signal.throwIfAborted()
    await input.onBatch([change], writing.profile)
  }
}

/** Keep the original data format, including v1 legacy prompt copies used by its strict validator. */
export function applyPromptChangesToRaw(raw: RawProject, changes: PromptChange[], profile: PromptProfile): RawProject {
  const result = structuredClone(raw)
  const assets = object(result.assets)
  const meta = object(result.meta)
  const profiles = { ...object(meta.asset_prompt_profiles) }
  const byCategory = new Map<string, Map<string, PromptChange>>()
  for (const change of changes) {
    const { asset, editPrompt } = change
    const category = poolNames[asset.category]
    const pool = assets[category]
    const row = Array.isArray(pool) && pool.find(r => Array.isArray(r) && r[0] === asset.canonicalName)
    if (!row) continue // Canvas-only split versions are represented by the project's identity rules.
    row[2] = promptChangeForCard(change)
    const versions = object(result.asset_versions)
    const specs = child(versions, category)
    const spec = child(specs, asset.canonicalName)
    if (change.statePrompts?.length) {
      result.asset_versions = { ...versions, [category]: { ...specs, [asset.canonicalName]: { ...spec, state_prompts: change.statePrompts } } }
    } else {
      delete spec.state_prompts
    }
    const table = byCategory.get(category) ?? new Map()
    table.set(asset.canonicalName, change)
    byCategory.set(category, table)
    profiles[category] = { ...object(profiles[category]), [asset.canonicalName]: profile }
    if (editPrompt) {
      const entries = [asset.category === 'character' ? child(result.look_edits, asset.canonicalName) :
        asset.category === 'prop' ? child(result.prop_edits, asset.canonicalName) : {},
        child(child(result.asset_versions, category), asset.canonicalName)]
      const entry = entries.find(e => typeof (e.source_asset ?? e.person_asset) === 'string')
      if (entry) {
        entry.edit_prompt = editPrompt
        if (isWardrobeEdit(asset)) entry.edit_kind = 'wardrobe'
      }
    }
  }
  updateLegacyPromptCopies(result, (category, name) => {
    const change = byCategory.get(category)?.get(name)
    return change && promptChangeForCard(change)
  })
  result.meta = { ...meta, asset_prompt_profiles: profiles }
  return result
}

export function applyPromptChangesToLibrary(library: DramaLibrary, changes: PromptChange[], profile: PromptProfile) {
  const byId = new Map(changes.map(change => [change.asset.id, change]))
  if (changes.some(change => !library.assets.includes(change.asset) || change.asset.archived)) {
    throw new Error('预览后资产已修改，请重新读取选中资产再改写。')
  }
  const assets = library.assets.map(asset => {
    const change = byId.get(asset.id)
    if (!change) return asset
    const prompt = promptChangeForCard(change)
    const skill = profile.promptSkillId ?? (profile.mode === 'builtin' ? '' : templateSource)
    const studio = { choices: { ...asset.studio?.choices }, texts: { ...asset.studio?.texts } }
    for (const state of change.statePrompts?.length ? change.statePrompts.map(s => s.label) : ['']) {
      delete studio.texts[studioKey(state, skill)]
      studio.choices[JSON.stringify(state)] = skill
    }
    return { ...asset, prompt, sourcePrompt: prompt, writingProfile: profile, statePrompts: change.statePrompts, studio,
      dependencies: change.editPrompt ? asset.dependencies.map(dep => ({ ...dep, editPrompt: change.editPrompt!,
        ...(isWardrobeEdit(asset) && { editKind: 'wardrobe' as const }) })) : asset.dependencies }
  })
  const identityRules = library.identityRules?.map(rule => {
    const editPrompt = byId.get(rule.targetId)?.editPrompt
    return rule.kind === 'split' && editPrompt ? { ...rule, editPrompt } : rule
  })
  return { ...library, assets, identityRules }
}
