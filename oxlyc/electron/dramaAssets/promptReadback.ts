import { restorePromptReview, reviewedWritingProfile, promptChangeForCard } from '../shared/drama/assetPromptReview'
import { imagePromptBody } from '../shared/drama/imagePromptBody'
import type { DramaAsset, DramaLibrary } from '../shared/drama/model'
import type { PromptProfile } from '../shared/drama/originalBreakdownMerge'
import { withoutWritingReport } from '../shared/drama/writingReport'
import { dramaPromptPreviewLink } from '../shared/dramaAnalysisTool'
import type { DramaSkillSource } from '../shared/dramaSkill'
import { digest } from './analysisStore'
import { readSkillDraft } from './draftStore'
import { materialPage } from './materialPage'

type Args = Record<string, unknown>
type SkillText = {
  prompt: string; negativePrompt?: string; promptSkillId?: string; profile: PromptProfile
  verbatimPromptFields?: boolean; editedFrom?: PromptProfile; skillNegativePrompt?: string | null
}
type Picture = { mediaKey: string }
type Generation = {
  history?: Picture[]; provisional?: Picture; selected?: Picture; turnaroundSources?: Record<string, unknown>
  writingByImage?: Record<string, SkillText>; runWriting?: SkillText; runTurnaroundSource?: unknown
  runSettings?: { imageSettings?: { negative_prompt?: unknown } }
}

/** Match the image editor's delivery order and exclude turnaround sheets and run-only negative overrides. */
function deliveredSkillText(document: Args, assetId: string) {
  const record = (document.generation as Record<string, Generation> | undefined)?.[assetId]
  if (!record) return []
  const run = record.runTurnaroundSource ? undefined : record.runWriting
  const images = [...(record.history ?? []), record.provisional, record.selected]
  return [run, ...images.map(image => image && !record.turnaroundSources?.[image.mediaKey]
    ? record.writingByImage?.[image.mediaKey] : undefined)].map(text => {
    if (!text) return
    const override = text === run && record.runSettings?.imageSettings?.negative_prompt
    if (text.skillNegativePrompt === undefined && (!override || override !== text.negativePrompt)) return text
    return { ...text, negativePrompt: text.skillNegativePrompt ?? undefined }
  })
}

function savedSkillText(document: Args, asset: DramaAsset, id: unknown) {
  const byWriter = document.preparedImageWritingBySkill as Record<string, Record<string, SkillText>> | undefined
  const latest = document.preparedImageWriting as Record<string, SkillText> | undefined
  const choices = new Map<string, SkillText>()
  const card = asset.writingProfile ?? asset.importedWritingProfile
  const cardId = card?.promptSkillId ?? (card?.mode === 'builtin' ? '' : undefined)
  const source = card && cardId !== undefined && asset.sourcePrompt.trim()
    ? { prompt: asset.sourcePrompt, promptSkillId: cardId, profile: card } : undefined
  for (const text of [!asset.writingProfile ? source : undefined, ...deliveredSkillText(document, asset.id).reverse(),
    asset.writingProfile ? source : undefined, latest?.[asset.id], ...Object.values(byWriter?.[asset.id] ?? {})]) {
    if (typeof text?.promptSkillId === 'string' && text.prompt?.trim() &&
        (text.profile?.mode === 'external' || text.profile?.mode === 'builtin')) choices.set(text.promptSkillId, text)
  }
  const selected = typeof id === 'string' ? choices.get(id) : choices.size === 1 ? [...choices.values()][0] : undefined
  if (!selected) return { choices: [...choices].map(([promptSkill, text]) => ({ promptSkill, name: text.profile.source })) }
  const clean = (text: string) => selected.verbatimPromptFields || selected.editedFrom ? text : withoutWritingReport(text)
  return { content: { prompt: imagePromptBody({ prompt: clean(selected.prompt),
    negativePrompt: selected.negativePrompt && clean(selected.negativePrompt) }) },
    profile: selected.profile, promptSkill: selected.promptSkillId }
}

function candidateText(root: string, projectId: string, document: Args, library: DramaLibrary, asset: DramaAsset) {
  const snapshot = readSkillDraft(root, projectId, 'library')
  const source = document.skillSource as DramaSkillSource | undefined
  const basis = digest([library.title, source?.script || document.importedScript || ''])
  const { review } = restorePromptReview(snapshot.value, { basis, category: 'all', scene: '', selection: '',
    wanted: [], accepted: [], changed: [] }, library)
  const change = review.changed.find(c => c.asset.id === asset.id)
  if (!change) return {}
  return { content: { prompt: promptChangeForCard(change), editPrompt: change.editPrompt, statePrompts: change.statePrompts },
    profile: reviewedWritingProfile(review.writing) }
}

/** This view is never an editable card read. Its receipt cannot authorize a write or a paid generation. */
export function promptReadback(root: string, projectId: string, args: Args, document: Args,
  library: DramaLibrary, asset: DramaAsset): Args {
  const candidate = args.promptView === 'candidate'
  const value = candidate ? candidateText(root, projectId, document, library, asset) : savedSkillText(document, asset, args.promptSkill)
  const scope = { assetId: asset.id, promptView: args.promptView,
    ...('promptSkill' in value && { promptSkill: value.promptSkill }) }
  const read = { action: 'read_card', ...scope }
  const base = { scope, assetId: asset.id, name: asset.name, category: asset.category }
  if (candidate && value.content && args.promptSkill !== undefined &&
      (typeof args.promptSkill !== 'string' || args.promptSkill !== value.profile?.promptSkillId && args.promptSkill !== value.profile?.source))
    return { ...base, status: 'prompt_unavailable', guide: '当前候选与指定的写词规则不符，不能用其他版本替代。' }
  if (!value.content) return { ...base, status: 'prompt_unavailable', ...('choices' in value && { choices: value.choices }),
    guide: candidate ? '没有可核实的待审核候选，可能已采纳、放弃或过期。明确告知用户。要看现有正式卡时另读，不把它当作旧候选。'
      : '按返回的已保存 promptSkill ID 选择需要的版本。若指定版本不存在，说明无法核实，不得改用其他版本。' }
  const version = digest(['prompt-view-v1', projectId, scope, value.content, value.profile])
  if ((args.offset || args.version !== undefined) && args.version !== version) return { status: 'version_conflict', read,
    guide: '该版本已经变化，请从头读取，不能拼接前一版。' }
  const serialized = JSON.stringify(value.content)
  return { ...base, status: 'prompt_ready', version,
    promptSource: { kind: args.promptView, label: candidate ? '待审核候选' : '已保存的写词成品', profile: value.profile },
    ...(candidate && { libraryLink: '[查看候选提示词](' + dramaPromptPreviewLink(projectId) + ')' }),
    ...(serialized.length <= 6000 ? value.content : { contentPage: materialPage('saved-prompt.json', serialized, args.offset, 6000) }),
    guide: '仅按 promptSource 标注来源，逐字贴出已保存的 prompt，另有不同的 editPrompt 时单列为垫图编辑指令。若 contentPage.complete=false，以相同 scope、version 和 nextOffset 续读。禁止猜测或写回。' }
}
