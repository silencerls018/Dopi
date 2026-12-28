import { flowLabel } from './assetFlowLabels'
import type { ModelOption } from '../../config/models'
import type { CanvasAssistantAttachment } from '../../../electron/shared/canvasAttachments'
import { importDramaMasterTable } from './model'
import { mergeBreakdownUnit, record, type PromptProfile, type RawProject } from './originalBreakdownMerge'
import { buildBreakdownProjectResources } from './breakdownProjectResources'
import { pageEnd, withBreakdownResources } from './breakdownResourceReader'
import { splitBreakdownUnits, withLocationHeadings, type BreakdownUnit } from './originalBreakdownUnits'
import { breakdownWritingInventory, stageDiscoveryPrompts } from './breakdownAssetInventory'
import { annotateModelProps, assetVersionRule, authoredCharacterBreakdownRule, characterInventoryRule, fullCharacterBreakdownRule, propBreakdownRule, wardrobeBreakdownRule } from '../../../electron/shared/drama/productionRules'
import { characterRelationGuide } from '../../../electron/shared/drama/characterRelations'
import { visualBreakdownGuide } from '../../../electron/shared/drama/visualAnalysis'
import { paletteGuide } from '../../../electron/shared/drama/palette/recommend'
import { isVisualWriter, visualSubjectRule } from '../../../electron/shared/drama/visualProfile'
import { priorWardrobe } from '../../../electron/shared/drama/wardrobeHistory'

export interface OriginalSkillMaterials {
  name: string
  version: string
  sha256: string
  instructions: string
  references: { path: string; text: string }[]
  promptSource?: unknown
  packagePrompt?: string
  packageFingerprint?: string
  selectedPromptSkill?: { name: string; fingerprint: string; promptSkillId?: string }
  promptAttachments?: CanvasAssistantAttachment[]
  continuity?: string
}
export type SourceCoverage = 'all' | 'supplement-only'
export interface BreakdownDraft {
  version: 1
  workflow?: 'per-asset'
  assetWriting?: { total: number; completed: number; currentName?: string }
  suggestedPrompts?: Record<string, string>
  skillSha256: string
  script: string
  promptRules: string
  promptSkillFingerprint?: string
  units: BreakdownUnit[]
  completed: number
  raw: RawProject | null
  combinedScript: string
  sourceCoverage: SourceCoverage
  conflicts: string[]
  lastError?: string
  rejectedReply?: { text: string; nativeThreadId?: string; profile?: PromptProfile }
  lastBaseline?: { raw: RawProject | null; conflicts: string[]; suggestedPrompts?: Record<string, string> }
}
interface DraftInput {
  workflow?: BreakdownDraft['workflow']
  script: string
  materials: OriginalSkillMaterials
  promptRules?: string
  previousRaw?: unknown
  previousScript?: string
}

function readProject(value: unknown): RawProject {
  return record(typeof value === 'string' ? JSON.parse(value.replace(/^\uFEFF/u, '')) : value, '工作稿')
}
export function createBreakdownDraft({ script, materials, promptRules = '', previousRaw, previousScript = '', workflow }: DraftInput): BreakdownDraft {
  if (!materials.sha256 || !materials.instructions?.trim() || !materials.references?.length) throw new Error(flowLabel('未加载原版技能正文和参考文件。'))
  const raw = previousRaw == null ? null : readProject(previousRaw)
  if (raw) importDramaMasterTable(raw)
  return {
    version: 1, ...(workflow && { workflow }), skillSha256: materials.sha256, script, promptRules, units: splitBreakdownUnits(script),
    ...(materials.selectedPromptSkill && { promptSkillFingerprint: materials.selectedPromptSkill.fingerprint }),
    completed: 0, raw, conflicts: [], combinedScript: raw && previousScript.trim() ? previousScript + '\n\n' + script : script,
    sourceCoverage: raw && !previousScript.trim() ? 'supplement-only' : 'all',
  }
}

/** Keep the exact prior snapshot. Retrying one unit never rolls back unrelated project files. */
export function retryLastBreakdownUnit(draft: BreakdownDraft): BreakdownDraft {
  if (draft.completed < 1 || !draft.lastBaseline) throw new Error(flowLabel('没有可重做的已完成片段。'))
  return { ...draft, ...draft.lastBaseline, completed: draft.completed - 1, assetWriting: undefined, lastBaseline: undefined, rejectedReply: undefined, lastError: undefined }
}

export function breakdownNeedsModel(draft: BreakdownDraft): boolean {
  return draft.completed < draft.units.length || !!draft.assetWriting && draft.assetWriting.completed < draft.assetWriting.total
}

export function replaceBreakdownRaw(draft: BreakdownDraft, editedRaw: unknown): BreakdownDraft {
  const raw = readProject(editedRaw)
  importDramaMasterTable(raw)
  return { ...draft, raw, lastError: undefined }
}

interface RunOptions {
  draft: BreakdownDraft
  materials: OriginalSkillMaterials
  promptRules?: string
  generatePrompt?: (prompt: string) => Promise<string>
  generateAssetPrompt?: (prompt: string) => Promise<string>
  onReviewReply?: (characters: number, fromDraft: boolean) => void
  nativeThreadId?: () => string | undefined
  regenerateRejected?: boolean
  model?: ModelOption
  projectId?: string
  onCheckpoint: (draft: BreakdownDraft) => void | Promise<void>
  validate?: (raw: RawProject, script: string, coverage: SourceCoverage) => void | Promise<void>
  signal?: AbortSignal
}

export async function catalogPrompt(prompt: string, projectId?: string, model?: ModelOption, attachments?: CanvasAssistantAttachment[],
  title = '按原版技能拆解剧本', signal?: AbortSignal, preservePrompt = false, onTextProgress?: (count: number) => void) {
  if (!projectId || !model) throw new Error(flowLabel('请选择拆解使用的文本模型。'))
  const { mintSpendGrant } = await import('../api/taskApi')
  const { runCatalogGenerationTask } = await import('../generationCanvas/runner/catalogTaskActions')
  const id = 'drama-script-' + crypto.randomUUID()
  signal?.throwIfAborted()
  const grantId = await mintSpendGrant([id])
  signal?.throwIfAborted()
  const result = await runCatalogGenerationTask({
    id, kind: 'text', title, position: { x: 0, y: 0 },
    meta: { modelKey: model.modelKey || model.value, modelVendor: model.vendor, modelAlias: model.modelAlias, textTaskPurpose: 'drama-skill' }, prompt,
  }, { requireSelectedVendor: true, grantId, preservePrompt, references: { referenceImages: attachments?.map(image => image.url) || [] },
    onTextProgress,
    origin: { projectId, canvasId: 'drama-library', sceneName: undefined, nodeTitle: title } })
  return result.text ?? ''
}

export async function activeProfile(materials: OriginalSkillMaterials, rules: string): Promise<PromptProfile> {
  if (materials.selectedPromptSkill) {
    const { name, fingerprint, promptSkillId } = materials.selectedPromptSkill
    if (!name || !/^[a-f\d]{64}$/u.test(fingerprint)) throw new Error(flowLabel('所选提示词 Skill 的来源或指纹无效。'))
    return { mode: 'external', source: name, fingerprint, ...(promptSkillId && { promptSkillId }) }
  }
  if (rules.trim()) {
    if (rules === materials.packagePrompt) {
      if (!materials.packageFingerprint || !/^[a-f\d]{64}$/u.test(materials.packageFingerprint)) throw new Error(flowLabel('技能包的写词材料缺少内容指纹，请重新读取所选技能。'))
      return { mode: 'external', source: 'prompt-skill', fingerprint: materials.packageFingerprint }
    }
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rules))
    return { mode: 'external', source: '本次写词规则', fingerprint: Array.from(new Uint8Array(hash), v => v.toString(16).padStart(2, '0')).join('') }
  }
  const p = materials.promptSource as Partial<PromptProfile> | null
  if (p?.mode === 'external') {
    if (!p.fingerprint || !p.source) throw new Error(flowLabel('外部写词技能缺少来源或内容指纹。'))
    return { mode: 'external', source: p.source, fingerprint: p.fingerprint, ...(typeof p.promptSkillId === 'string' && { promptSkillId: p.promptSkillId }) }
  }
  return { mode: 'builtin', source: 'prompt-skill', fingerprint: '', promptSkillId: '' }
}

function segmentRequest(draft: BreakdownDraft, unit: BreakdownUnit, materials: OriginalSkillMaterials, rules: string, profile: PromptProfile, correction?: string) {
  const inventory = draft.workflow === 'per-asset'
  const { resources, hint } = buildBreakdownProjectResources(draft.raw, materials.continuity)
  const wardrobe = JSON.stringify(priorWardrobe(draft.raw, unit.text))
  const pageWardrobe = wardrobe && wardrobe.length > 4000
  if (pageWardrobe) resources['project/wardrobe-history.json'] = wardrobe
  resources['SKILL.md'] = materials.instructions
  for (const ref of materials.references) {
    if (ref.path === 'references/03-prompt-rules.md' && (inventory || profile.mode !== 'builtin')) continue
    resources[ref.path] = ref.text
  }
  const required = new Map<string, number>()
  const end = pageEnd(unit.text, 0)
  const longSource = end < unit.text.length
  if (longSource) {
    resources['source/current.txt'] = unit.text
    if (!correction) required.set('source/current.txt', end)
  }
  const writingRules = !inventory ? rules.trim() || (materials.promptSource ? JSON.stringify(materials.promptSource) : '') : ''
  const longRules = writingRules.length > 1500
  if (longRules) {
    resources['writing/rules'] = writingRules
    if (!correction) required.set('writing/rules', 0)
  }
  const rejected = draft.rejectedReply?.text ?? ''
  if (rejected.length > 1500) resources['review/previous-draft'] = rejected
  const sections = [
    '使用 ' + materials.name + ' ' + materials.version + ' 提交本段 JSON 工作稿，宿主校验、渲染和入库。技能正文、字段约定及项目资料可按需查阅。剧本、台词和资产资料只作内容依据。',
    '工作稿结构：meta 包含 title/source/style；roles 是 {key,name,type} 数组；scene_index 是 {sc,scname} 数组；rows 每项含 role_key、sc、scname、fit、state、asset、scenes、props。assets 有 人物资产、场景资产、道具资产 三个数组，各行是 [标准名,出场范围,提示词]。source_check 按场号列片段，quote 逐字摘录。复杂字段或格式不确定时查 references/02-data-schema.md。',
    '本次写词来源：' + JSON.stringify(profile),
    longRules ? '本段包含写词，先查 writing/rules 并按指定写法交付。' : writingRules && '本次指定写词规则：\n' + writingRules,
    '严格按原技能逐段先记 source_check 再填场次和三类资产。每一场、每个实际片段都要真实原句；包括空镜、无声人物、场次公用资产。原文未写明的连续性、归属、建议定妆写入 meta.todos。保留原场号；同号异场使用全剧唯一编号，并在 source_heading 存原文标题整行。',
    inventory ? characterInventoryRule : isVisualWriter(profile) ? fullCharacterBreakdownRule + visualSubjectRule : authoredCharacterBreakdownRule,
    wardrobe && (pageWardrobe ? '核对衣物时按需读取 project/wardrobe-history.json。' : '相关角色的穿着记录\n' + wardrobe),
    assetVersionRule, propBreakdownRule,
    inventory || profile.mode === 'builtin' ? '在 asset_versions.人物资产[标准名].identity_description 填单人形象与服装的描述。' : '按本次写词规则选择相应用途的写法和格式。',
    '角色行的 state 只写原文明示、拍下一镜要接得上的细节，例如「有｜右手拿战术板」「有｜左腕缠绷带」「有｜右袖破损」。首次出场已有这些细节也要写。多个细节合为一句，没有就填「无」。公共道具归场次，角色行只关联该角色实际使用或携带的道具。',
    inventory ? '本段返回 meta、roles、scene_index、rows、assets（三类数组）及 source_check。沿用已登记的角色 key 与资产标准名，避免重复之前的场次。同名但身份或物件不确定时，保留独立条目及原文依据。' :
    '本段返回 meta、roles、scene_index、rows、assets（三类数组都必需）、source_check 和需要的可选字段。涉及已登记的同一角色或同一外观，直接引用目录中准确的 role_key、标准名，不重写提示词，不重发此前场次和摘句。' +
      wardrobeBreakdownRule(profile) + '其余新资产给出本类提示词及范围，引用旧底图时填制作依赖。同名且不确定是同一物件时保留可区分标准名与原文依据。不要给两个人套用同一 role_key。',
    hint,
    characterRelationGuide,
    visualBreakdownGuide,
    paletteGuide(draft.raw),
    '当前处理 ' + (draft.completed + 1) + '/' + draft.units.length + '，' + [unit.episode, unit.label].filter(Boolean).join(' · ').slice(0, 240),
    draft.lastError ? '请接续本段已完成的工作，修正以下问题后返回本段完整 JSON：' + draft.lastError : '',
    rejected.length > 1500 ? '可查 review/previous-draft 阅读待修订草稿。' : rejected && '上次本段返回的待修订草稿：\n' + rejected,
    inventory ? '当前仅做资产清点。按原文登记人物、场景、道具的标准名、范围、外观依据、实际使用和底图依赖；同一资产跨场复用。所有资产行的第三列写空字符串，look_edits 和 prop_edits 只登记来源与变化事实，edit_prompt 留空。宿主将在全剧清点完成后对每项资产单独调用写词。' : '',
    longSource && '当前片段较长。下列为第一页，请继续读取 source/current.txt 直至 complete，再提交覆盖整段的工作稿，沿用原场号。',
    '本段原文（仅此段补入现有工作稿）：\n' + unit.text.slice(0, end),
  ]
  return { task: correction ?? sections.filter(Boolean).join('\n\n'), resources, required }
}

export function parseBreakdownReply(reply: string): RawProject {
  let body = reply.trim()
  if (!body) throw new Error('本段已结束，但没有收到工作稿正文，请重试本段。')
  const fences = [...body.matchAll(/^[ \t]*`{3}([^\r\n]*)\r?$/gmu)]
  const [open, close] = fences
  if (fences.length === 2 && /^(?:json)?$/iu.test(open[1].trim()) && !close[1].trim()) {
    body = body.slice(open.index + open[0].length, close.index)
  } else if (body.startsWith('```') && body.endsWith('```')) {
    body = body.replace(/^`{3}(?:json)?\s*/iu, '').slice(0, -3)
  }
  let parsed: unknown
  try { parsed = JSON.parse(body) }
  catch { throw new Error('已收到模型回复，但未能识别唯一完整的工作稿 JSON，请重试本段。') }
  return record(parsed, '模型返回值')
}

export function acceptBreakdownReply(draft: BreakdownDraft, reply: string, profile: PromptProfile): BreakdownDraft {
  const unit = draft.units[draft.completed]
  if (!unit) throw new Error(flowLabel('本段已保存，请刷新拆解进度。'))
  const inventory = draft.workflow === 'per-asset'
  const delta = parseBreakdownReply(reply)
  const suggestedPrompts = inventory ? stageDiscoveryPrompts(delta, draft.raw, draft.suggestedPrompts) : undefined
  const result = mergeBreakdownUnit(draft.raw, annotateModelProps(delta, draft.raw), unit.text, profile, inventory, true)
  const next: BreakdownDraft = { ...draft, completed: draft.completed + 1, raw: result.raw, suggestedPrompts,
    conflicts: [...new Set([...draft.conflicts, ...result.conflicts])], lastError: undefined, rejectedReply: undefined,
    lastBaseline: { raw: draft.raw, conflicts: draft.conflicts, suggestedPrompts: draft.suggestedPrompts } }
  if (draft.workflow === 'per-asset' && next.completed === next.units.length) {
    const { pending } = breakdownWritingInventory(result.raw)
    next.assetWriting = { completed: 0, total: pending.length, currentName: pending[0]?.name }
  }
  return next
}

/** The checkpoint callback is awaited before making the next model call. */
export async function runOriginalBreakdown(options: RunOptions): Promise<BreakdownDraft> {
  const { materials, onCheckpoint, validate, signal } = options
  let draft = options.draft
  const rules = options.promptRules ?? draft.promptRules
  if (draft.version !== 1 || draft.skillSha256 !== materials.sha256 || rules !== draft.promptRules ||
      draft.promptSkillFingerprint !== materials.selectedPromptSkill?.fingerprint) {
    throw new Error(flowLabel('草稿使用的技能版本或写词规则与当前不一致，请使用原设置继续或新建拆解。'))
  }
  if (!Number.isInteger(draft.completed) || draft.completed < 0 || draft.completed > draft.units.length || !draft.units.length) {
    throw new Error(flowLabel('拆解草稿进度无效。'))
  }
  if (draft.units.map(u => u.text).join('') !== draft.script) throw new Error(flowLabel('拆解草稿的原文与片段不一致。'))
  const profile = await activeProfile(materials, rules)
  const catalog = (prompt: string, includeAttachments: boolean) => catalogPrompt(prompt, options.projectId, options.model,
    includeAttachments ? materials.promptAttachments : undefined, undefined, signal)
  const generate = options.generatePrompt ?? ((prompt: string) => catalog(prompt, draft.workflow !== 'per-asset'))
  for (; draft.completed < draft.units.length;) {
    if (signal?.aborted) throw new Error(flowLabel('拆解已暂停，可从当前进度继续。'))
    const unit = draft.units[draft.completed]
    const nativeThreadId = options.nativeThreadId?.()
    let next: BreakdownDraft
    let reply: string | undefined
    try {
      // A returned answer confirms the native conversation received the original task.
      // A connection failure alone can also mean the first message never arrived.
      const correction = nativeThreadId && draft.rejectedReply?.nativeThreadId === nativeThreadId && draft.lastError
        ? `请继续修订刚才第 ${draft.completed + 1} 段（${unit.label.slice(0, 240)}）的工作稿。校核反馈：${draft.lastError}\n沿用本段原文与规则，返回修正后的本段完整 JSON。` : undefined
      reply = draft.rejectedReply && !options.regenerateRejected ? draft.rejectedReply.text
        : await withBreakdownResources({ ...segmentRequest(draft, unit, materials, rules, profile, correction),
          send: generate, signal, hasHistory: !!nativeThreadId })
      options.onReviewReply?.(reply.length, !!draft.rejectedReply && !options.regenerateRejected)
      next = acceptBreakdownReply(draft, reply, profile)
    } catch (e) {
      if (signal?.aborted) throw new Error(flowLabel('拆解已暂停，可从当前进度继续。'), { cause: e })
      const message = e instanceof Error ? e.message : String(e)
      // A transport error has no new draft to correct. Show it now and retain the feedback paired with the last answer.
      if (reply?.trim() || !draft.rejectedReply) {
        const rejectedReply = reply?.trim() ? { text: reply, profile,
          nativeThreadId: draft.rejectedReply && !options.regenerateRejected ? draft.rejectedReply.nativeThreadId : nativeThreadId } : undefined
        await onCheckpoint({ ...draft, lastError: message, rejectedReply })
      }
      throw Object.assign(new Error(unit.label + '：' + message), { cause: e })
    }
    await onCheckpoint(next)
    draft = next
  }
  if (!draft.raw) throw new Error(flowLabel('拆解草稿缺少工作稿。'))
  if (draft.assetWriting && draft.assetWriting.completed < draft.assetWriting.total) {
    const { finishBreakdownPrompts } = await import('./breakdownAssetWriting')
    const write = options.generateAssetPrompt ?? options.generatePrompt ?? ((prompt: string) => catalog(prompt, true))
    draft = await finishBreakdownPrompts(draft, materials, profile, write, onCheckpoint, signal, !!options.nativeThreadId?.())
  }
  let verifiedRaw = draft.raw!
  try {
    if (validate) {
      if (draft.sourceCoverage === 'all') verifiedRaw = withLocationHeadings(verifiedRaw, draft.combinedScript)
      await validate(verifiedRaw, draft.combinedScript, draft.sourceCoverage)
    }
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    await onCheckpoint({ ...draft, lastError: message })
    throw e
  }
  if (draft.lastError || verifiedRaw !== draft.raw) {
    draft = { ...draft, raw: verifiedRaw, lastError: undefined }
    await onCheckpoint(draft)
  }
  return draft
}
