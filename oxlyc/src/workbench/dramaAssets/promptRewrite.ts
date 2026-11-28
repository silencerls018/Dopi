import { bundledDramaSkillId, type BoundWritingSkill } from '../../../electron/shared/dramaSkill'
import { basicPortraitPrompt } from '../../../electron/shared/drama/characterBases'
import { basicPortraitRule, characterIdentityRule, includedProps } from '../../../electron/shared/drama/productionRules'
import { dramaAssetImagePrompt, isWardrobeEdit, referenceChange, wardrobeEditPrompt } from '../../../electron/shared/drama/wardrobeEdit'
import type { CanvasAssistantAttachment } from '../../../electron/shared/canvasAttachments'
import { getDesktopBridge } from '../../desktop/bridge'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import type { DramaAsset, DramaLibrary } from './model'
import { activeProfile, catalogPrompt } from './originalBreakdown'
import type { PromptProfile, RawProject } from './originalBreakdownMerge'
import { resolveDramaPromptSelection } from './promptSkillSelection'
import { requestSkillWorkDraft } from './skillAssistant'
import type { DramaExecutionSelection } from './dramaExecutionSelection'
import { useWritingSkillFiles } from './writingSkillReader'
import type { DramaReferenceOverrides } from './generationReferences'
import { dramaHeadingLanguage, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { resolveDramaImageWriting, selectDramaPromptText } from './imagePromptSelection'

export type PromptChange = { asset: DramaAsset; prompt: string; editPrompt?: string; negativePrompt?: string; promptLanguage?: DramaPromptLanguage }
export function promptChangeForCard(change: PromptChange) {
  return change.negativePrompt ? change.prompt + '\n\nNegative prompt: ' + change.negativePrompt : change.prompt
}
export type DramaImageTarget = {
  modelKey: string; vendor?: string; label?: string; parameters?: Record<string, unknown>
}
export type WritingRules = {
  skillId: string; promptSkillId?: string; rules: string; profile: PromptProfile; attachments?: CanvasAssistantAttachment[]
  bound?: BoundWritingSkill
}
export const poolNames = { character: '人物资产', scene: '场景资产', prop: '道具资产' } as const

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function child(value: unknown, key: string) {
  const parent = object(value)
  return Object.prototype.hasOwnProperty.call(parent, key) ? object(parent[key]) : {}
}

export function sourceWritingProfile(raw: RawProject | undefined, asset: DramaAsset): PromptProfile | undefined {
  if (asset.writingProfile) return asset.writingProfile
  if (!raw) return
  const meta = object(raw.meta)
  const category = poolNames[asset.category]
  const perAsset = child(child(meta.asset_prompt_profiles, category), asset.canonicalName)
  const result = perAsset.mode === undefined ? object(meta.prompt_profile) : perAsset
  if ((result.mode === 'external' || result.mode === 'builtin') && typeof result.source === 'string' && typeof result.fingerprint === 'string') {
    return { mode: result.mode, source: result.source, fingerprint: result.fingerprint }
  }
}

export function parsePromptChanges(reply: string, assets: DramaAsset[], forImage = false, language = forImage ? 'en' as DramaPromptLanguage : undefined): PromptChange[] {
  const text = reply.trim()
  // Writing skills may surround their one JSON deliverable with a review and handoff notes.
  const fences = [...text.matchAll(/^[ \t]*```([^\r\n]*)\r?$/gm)]
  const [opening, closing] = fences
  let body = text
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
    return promptChangeFromRow(asset, row, forImage, language)
  })
}

function promptChangeFromRow(asset: DramaAsset, row: Record<string, unknown>, forImage: boolean, language?: DramaPromptLanguage): PromptChange {
  if (typeof row.prompt !== 'string' || !row.prompt.trim()) throw new Error('缺少完整提示词：' + asset.name)
  const raw = { prompt: row.prompt, ...(typeof row.negativePrompt === 'string' && row.negativePrompt.trim() && { negativePrompt: row.negativePrompt }) }
  const selected = language ? resolveDramaImageWriting(raw, language, asset.name) : raw
  const { prompt, negativePrompt: negative } = selected
  const provenance = 'promptLanguage' in selected && selected.promptLanguage ? { promptLanguage: selected.promptLanguage as DramaPromptLanguage } : {}
  const edit = asset.dependencies.length && typeof row.editPrompt === 'string' && row.editPrompt.trim() ? row.editPrompt : ''
  const editPrompt = language && edit ? selectDramaPromptText(edit, language, asset.name) : edit
  // Generating an image uses the finished provider text; the reference link can carry a separate edit.
  if (isWardrobeEdit(asset) && forImage) return { asset, ...provenance, prompt, editPrompt: editPrompt || prompt, ...(negative && { negativePrompt: negative }) }
  if (isWardrobeEdit(asset)) {
    const wardrobe = wardrobeEditPrompt({ ...asset, prompt, sourcePrompt: prompt,
      dependencies: asset.dependencies.map(dep => ({ ...dep, editPrompt: editPrompt || prompt, editKind: 'wardrobe' })) })
    if (!wardrobe) throw new Error('缺少具体的换装指令：' + asset.name)
    return { asset, ...provenance, prompt: wardrobe, editPrompt: wardrobe, ...(negative && { negativePrompt: negative }) }
  }
  if (!forImage && asset.category === 'character' && editPrompt) {
    return { asset, ...provenance, prompt: editPrompt, editPrompt, ...(negative && { negativePrompt: negative }) }
  }
  if (!forImage && asset.dependencies.length && !editPrompt) throw new Error('缺少参考图编辑提示词：' + asset.name)
  return { asset, ...provenance, prompt, ...(negative && { negativePrompt: negative }), ...(editPrompt && { editPrompt }) }
}

const writingSections = {
  prompt: ['final prompt', 'positive prompt', 'prompt', '最终提示词', '正向提示词', '成品提示词', '提示词正文', '提示词'],
  negativePrompt: ['negative prompt', '负向提示词', '反向提示词', '负面提示词'],
  editPrompt: ['edit prompt', 'reference image edit prompt', '编辑提示词', '编辑指令', '参考图编辑提示词', '参考图编辑指令'],
  notes: ['creative meeting', 'modules', '模块要点', '模块产出', '创作会议', '创作会议要点', '会议记录', '自检', '交付说明', '示例', 'example'],
}
type WritingSection = keyof typeof writingSections
const sectionNames = new Map(Object.entries(writingSections).flatMap(([key, labels]) =>
  labels.map(label => [label, key as WritingSection] as const)))

function writingHeading(line: string) {
  const heading = line.trim().replace(/^#{1,6}\s+/, '')
  const match = /^(?:\*\*|__|【)?([^:*：_】]+?)(?:\*\*|__|】)?(?:\s*[：:]\s*(?:\*\*|__)?\s*(.*)|\s*)$/.exec(heading)
  if (!match) return
  const label = match[1].trim().toLowerCase()
  const language = dramaHeadingLanguage(label)
  const base = language ? label.replace(/\s*[(（][^()（）]+[)）]$/u, '').trim() : label
  let section: WritingSection | 'language' | undefined = sectionNames.get(base)
  if (!section && language) {
    section = /negative|负向|反向|负面/u.test(base) ? 'negativePrompt' : /edit|编辑/u.test(base) ? 'editPrompt'
      : /prompt|提示词/u.test(base) ? 'prompt' : 'language'
  }
  if (section) return { section, language, inline: match[2] || '' }
}

/** A local request owns one asset, so ordinary writing never needs a model-authored ID. */
export function parseSingleAssetWriting(reply: string, asset: DramaAsset, forImage = false, language = forImage ? 'en' as DramaPromptLanguage : undefined): PromptChange {
  const text = reply.trim()
  if (!text) throw new Error('写词助手未返回内容：' + asset.name)
  // Previously released writers can still send their ID-bearing envelope, including truncated ones.
  const opening = text.indexOf('{')
  const candidate = opening < 0 ? '' : text.slice(opening)
  if (/^\{\s*"assets"\s*:/.test(candidate)) {
    const end = candidate.lastIndexOf('}')
    let value: unknown
    try { value = JSON.parse(candidate.slice(0, end + 1)) }
    catch { return parsePromptChanges(text, [asset], forImage, language)[0] }
    const rows = object(value).assets
    if (Array.isArray(rows) && (!rows.length || rows.some(row => 'prompt' in object(row) || 'id' in object(row)))) {
      return parsePromptChanges(text, [asset], forImage, language)[0]
    }
  }

  const newline = reply.includes('\r\n') ? '\r\n' : '\n'
  const preamble: string[] = []
  let body = preamble
  let current: WritingSection | 'preamble' = 'preamble'
  let fence: string | undefined
  let hasFence = false
  const seen = new Set<WritingSection>()
  const blocks = new Map<WritingSection, { language?: DramaPromptLanguage; lines: string[] }[]>()
  let groupLanguage: DramaPromptLanguage | undefined
  const lines = text.split(/\r?\n/)
  for (const [index, line] of lines.entries()) {
    const marker = /^\s*```([\w+-]*)\s*$/.exec(line)
    if (marker) {
      hasFence = true
      if (fence !== undefined && marker[1]) throw new Error('写词回复的代码块未闭合：' + asset.name)
      fence = fence === undefined ? marker[1].toLowerCase() : undefined
      if (current !== 'notes' && fence && !['text', 'plaintext', 'txt', 'markdown', 'md', 'json'].includes(fence)) {
        throw new Error('写词助手返回了代码示例：' + asset.name)
      }
      continue
    }
    const heading = writingHeading(line)
    if (heading?.section === 'language') {
      // A language header immediately before FINAL PROMPT scopes the following field headings.
      const next = !heading.inline && lines.slice(index + 1).find(value => value.trim() && !/^[=\s`*-]+$/.test(value))
      if (next && writingHeading(next)?.section === 'prompt') groupLanguage = heading.language
      else if (current !== 'notes') body.push(line)
    } else if (heading) {
      current = heading.section
      if (current !== 'notes') {
        const blockLanguage = heading.language ?? groupLanguage
        const previous = blocks.get(current) ?? []
        if (previous.length && (!blockLanguage || previous.some(block => !block.language || block.language === blockLanguage))) {
          throw new Error('写词回复包含重复的成品段落：' + asset.name)
        }
        body = []
        blocks.set(current, [...previous, { language: blockLanguage, lines: body }])
      }
      seen.add(current)
      if (current !== 'notes' && heading.inline) body.push(heading.inline)
    } else if (current !== 'notes') body.push(line)
  }
  if (fence !== undefined) throw new Error('写词回复的代码块未闭合：' + asset.name)
  const content = (lines: string[]) => {
    // The bundled skill surrounds each section with divider lines. Keep internal paragraphs intact.
    const boundary = (line: string) => !line.trim() || seen.size > 0 && /^\s*(?:={3,}|-{3,}|\*{3,})\s*$/.test(line)
    let first = 0, last = lines.length
    while (first < last && boundary(lines[first])) first++
    while (last > first && boundary(lines[last - 1])) last--
    return lines.slice(first, last).join(newline)
  }
  const field = (key: 'prompt' | 'negativePrompt' | 'editPrompt') => {
    const parts = blocks.get(key) ?? []
    // One labelled section has no alternative and still supplies a usable original.
    if (parts.length <= 1) return content(parts[0]?.lines ?? [])
    return parts.map(part => (part.language === 'en' ? 'English:' : '中文：') + newline + content(part.lines)).join(newline + newline)
  }
  const prompt = !hasFence && !seen.size ? reply
    : seen.has('prompt') || seen.has('notes') ? field('prompt') : content(preamble)
  if (!prompt.trim() || /^(?:我(?:将(?:先)?|会(?:先)?|先|来)(?:读取|检查|分析|整理|查看|编写|撰写)|正在(?:思考|分析|读取)(?:中|[。.！!…]|$)|I(?:'ll| will) (?:first |now )?(?:read|review|check|analy[sz]e|inspect)\b|(?:Error|错误)\s*[:：])/i.test(prompt.trimStart())) {
    throw new Error('写词助手未交付该资产的成品提示词：' + asset.name)
  }
  if (prompt.trimStart().startsWith('{') && /"assets"\s*:/.test(prompt)) {
    let structured: unknown
    try { structured = JSON.parse(prompt) } catch { /* A model-specific prompt can mix notation and prose. */ }
    const rows = object(structured).assets
    if (Array.isArray(rows) && rows.some(row => 'prompt' in object(row) || 'id' in object(row))) {
      return parsePromptChanges(prompt, [asset], forImage, language)[0]
    }
  }
  return promptChangeFromRow(asset, { prompt, negativePrompt: field('negativePrompt'),
    editPrompt: field('editPrompt') || (asset.dependencies.length ? prompt : undefined) }, forImage, language)
}

type RewriteRequest = {
  libraryAssets?: readonly DramaAsset[]
  projectId: string; canvasId: string; preferences: CanvasAssistantPreferences; skillId?: string
  promptSkillId: string; title: string; assets: DramaAsset[]; signal: AbortSignal
  onBatch: (changes: PromptChange[], profile: PromptProfile) => void; onStatus: (text: string) => void
  writing?: WritingRules; onRules?: (writing: WritingRules) => void
  imageTarget?: DramaImageTarget; writingExecution?: DramaExecutionSelection
  imagePromptLanguage?: DramaPromptLanguage
  referenceOverrides?: DramaReferenceOverrides; outfitNotes?: Record<string, string>; outfitReferences?: DramaReferenceOverrides
}
export async function resolveWritingRules(input: Pick<RewriteRequest, 'projectId' | 'skillId' | 'promptSkillId' | 'writing'>): Promise<WritingRules> {
  const bridge = getDesktopBridge()?.dramaAssets
  if (!bridge) throw new Error('无法读取项目写词设置，请重开桌面端。')
  const saved = input.writing
  const skillId = saved?.skillId || input.skillId || bundledDramaSkillId
  if (saved?.bound) return saved
  const selectedId = saved ? saved.promptSkillId : input.promptSkillId
  if (selectedId && (!saved || saved.profile.mode === 'external' && saved.profile.source !== '本次写词规则')) {
    const bound = await bridge.bindWritingSkill(input.projectId, selectedId, saved?.profile.fingerprint)
    return { skillId, promptSkillId: selectedId, rules: '', bound,
      profile: { mode: 'external', source: bound.name, fingerprint: bound.fingerprint } }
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

export function assetWritingInput(asset: DramaAsset, referenceOverrides?: DramaReferenceOverrides, outfitNotes?: Record<string, string>,
  outfitReferences?: DramaReferenceOverrides, libraryAssets: readonly DramaAsset[] = []) {
  const wardrobe = wardrobeEditPrompt(asset)
  const chosen = asset.category === 'character' && referenceOverrides?.[asset.id]
  const outfit = asset.category === 'character' && (chosen || asset.dependencies.length) && outfitNotes?.[asset.id]?.trim()
  const clothing = asset.category === 'character' && outfitReferences?.[asset.id]
  const references = asset.dependencies.map(d => ({ name: d.sourceName, editPrompt: wardrobe ?? d.editPrompt }))
  if (chosen) {
    const source = { name: chosen.sourceName, editPrompt: outfit || (references.length === 1 ? references[0].editPrompt : '') || '保持原型图中的人物身份' }
    if (references.length === 1) references[0] = source
    else references.unshift(source)
  }
  if (clothing) references.splice(1, 0, { name: clothing.sourceName, editPrompt: '图2是服装参考。将其服装换到图1的人物身上，仅取服装款式、材质、颜色、图案与穿法。' })
  return {
    id: asset.id, category: poolNames[asset.category], name: asset.canonicalName, displayName: asset.name,
    subject: asset.subject, variant: asset.variant, states: asset.states, currentPrompt: chosen && !asset.dependencies.length ? outfit || asset.variant || '' : asset.category === 'character' ? dramaAssetImagePrompt(asset) : asset.prompt,
    ...(wardrobe !== undefined && { edit_kind: 'wardrobe' }),
    ...(chosen && { characterReference: chosen.sourceName }),
    ...(clothing && { referenceImageRoles: { image1: '角色原型，沿用人物身份与构图', image2: '服装参考，只使用衣服，不采用穿衣者身份或背景' } }),
    ...(outfit && { requestedOutfit: outfit }),
    uses: asset.usages, references, includedProps: includedProps(asset.id, libraryAssets),
  }
}

async function requestWriting(input: RewriteRequest, writing: WritingRules, prompt: string) {
  const execution = input.writingExecution
  const attachments = writing.attachments
  if (execution?.kind !== 'api') {
    if (execution?.kind === 'native' && (execution.agent === 'doubao' || execution.agent === 'doubaocli') && attachments?.length) {
      throw new Error('此写词 Skill 含参考图，请选择支持读图的写词助手或文本 API。')
    }
    return requestSkillWorkDraft({ ...input, skillId: writing.skillId, writingSkillName: writing.profile.source, boundSkill: writing.bound,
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
        modelAlias: choice.modelAlias, label: choice.label }, images, '编写资产图提示词', input.signal, !!writing.bound)
    }
    const requestId = crypto.randomUUID()
    const cancel = () => { void api.cancelWritingApi(input.projectId, requestId).catch(() => {}) }
    input.signal.addEventListener('abort', cancel, { once: true })
    try { return await api.writeWithApi(input.projectId, requestId, choice.id, message, images) }
    finally { input.signal.removeEventListener('abort', cancel) }
  }
  return writing.bound ? useWritingSkillFiles({ projectId: input.projectId, skill: writing.bound, task: prompt, signal: input.signal, send })
    : send(prompt, attachments)
}

export async function generateAssetPromptChanges(input: RewriteRequest) {
  const writing = await resolveWritingRules(input)
  const { rules, profile } = writing
  input.onRules?.(writing)
  // The request owns its asset, so the writer can deliver the image prompt in its native format.
  for (const [index, asset] of input.assets.entries()) {
    input.signal.throwIfAborted()
    const card = assetWritingInput(asset, input.referenceOverrides, input.outfitNotes, input.outfitReferences, input.libraryAssets)
    const progress = `${index + 1}/${input.assets.length} · ${asset.name}`
    input.onStatus(`正在写词（${progress}）`)
    const prompt = [
      '为下方这一项资产编写图片提示词。直接回复可以交给图片模型的成品，保留所选 Skill 要求的语言、段落、换行和模型专用语法。准备、会议与自检在内部完成。',
      '按目标图片模型选择 Skill 中适用的写法。资产卡旧词提供事实和身份参考。',
      ...(input.imagePromptLanguage ? [`本次生图选择${input.imagePromptLanguage === 'zh' ? '中文' : '英文'}版本。若 Skill 或原文提供中英文两版，正向、负向和参考图编辑指令均交付所选版本。单语原词沿用原文，保留专名、参数和引用。`] : []),
      ...(asset.category === 'character' ? [characterIdentityRule, ...(!card.references.length ? [basicPortraitRule] : [])] : []),
      ...(card.includedProps.length ? ['includedProps 是用户选定随本图一起制作的物件，请写入成品提示词。'] : []),
      ...(card.referenceImageRoles ? ['图片模型将按顺序收到参考图。成品中明确图1提供人物身份，图2提供目标服装。以图2覆盖资产卡里的旧着装，服装细节以图为准。'] : []),
      '有底图时，把需要的参考关系与实际改动按 Skill 的写法纳入最终成品 prompt。换装卡的资产意图是改变指定衣物并保持人物身份。',
      ...(card.requestedOutfit ? ['requestedOutfit 是用户本次指定的服装要求，优先于资产卡中的旧服装描述。保持角色原型图中的人物身份。'] : []),
      ...(!input.imageTarget && asset.dependencies.length ? ['如果有单独的参考图编辑指令，请另起一段，以「参考图编辑指令：」开头。'] : []),
      ...(input.imageTarget ? ['本次目标图片模型与参数（仅用作选择 Skill 写法的上下文）：\n' + JSON.stringify(input.imageTarget)] : []),
      '项目 ' + input.title, writing.bound ? '本次写词 Skill：' + writing.bound.name : '写词规则\n' + rules,
      '资产资料及原文摘句（作为内容依据）：\n' + JSON.stringify([card]),
    ].join('\n\n')
    const reply = await requestWriting({ ...input, onStatus: status => input.onStatus(`${progress} · ${status}`) }, writing, prompt)
    input.signal.throwIfAborted()
    const change = parseSingleAssetWriting(reply, asset, !!input.imageTarget, input.imagePromptLanguage)
    if (asset.category === 'character') {
      if (!card.references.length && profile.mode === 'builtin') change.prompt = basicPortraitPrompt(change.prompt, change.promptLanguage)
      if (card.references.length) {
        change.prompt = referenceChange(change.prompt) || referenceChange(change.editPrompt || '') || dramaAssetImagePrompt(asset)
        if (change.editPrompt) change.editPrompt = referenceChange(change.editPrompt) || change.prompt
        if (!change.prompt) throw new Error('本次写词缺少具体的造型或状态变化。')
      }
    }
    input.onBatch([change], profile)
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
  const updateCopies = (entry: unknown) => {
    const record = object(entry)
    const character = byCategory.get(poolNames.character)?.get(String(record.asset))
    if (character && typeof record.prompt === 'string') record.prompt = promptChangeForCard(character)
    for (const kind of ['scene', 'prop'] as const) {
      const names = record[kind === 'scene' ? 'scenes' : 'props']
      const copies = record[kind + '_items']
      if (!Array.isArray(names) || !Array.isArray(copies)) continue
      const aliases = child(result.canon, kind)
      copies.forEach((pair, index) => {
        const name = names[index]
        const canonical = Object.prototype.hasOwnProperty.call(aliases, name) ? aliases[name] : name
        const change = byCategory.get(poolNames[kind])?.get(String(canonical))
        if (change && Array.isArray(pair)) pair[1] = promptChangeForCard(change)
      })
    }
  }
  if (Array.isArray(result.rows)) result.rows.forEach(updateCopies)
  if (Array.isArray(result.scene_index)) result.scene_index.forEach(scene => {
    updateCopies(scene)
    if (Array.isArray(scene.public_fragments)) scene.public_fragments.forEach(updateCopies)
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
    return { ...asset, prompt, sourcePrompt: prompt, writingProfile: profile,
      dependencies: change.editPrompt ? asset.dependencies.map(dep => ({ ...dep, editPrompt: change.editPrompt!,
        ...(isWardrobeEdit(asset) && { editKind: 'wardrobe' as const }) })) : asset.dependencies }
  })
  const identityRules = library.identityRules?.map(rule => {
    const editPrompt = byId.get(rule.targetId)?.editPrompt
    return rule.kind === 'split' && editPrompt ? { ...rule, editPrompt } : rule
  })
  return { ...library, assets, identityRules }
}
