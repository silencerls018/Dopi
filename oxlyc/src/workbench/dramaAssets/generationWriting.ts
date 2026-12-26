import { includedProps } from '../../../electron/shared/drama/productionRules'
import { composeStudioText, studioKey } from '../../../electron/shared/drama/studioPrompt'
import { isVisualWriter, mergeVisualProfile } from '../../../electron/shared/drama/visualProfile'
import { dramaAssetImagePrompt, wardrobeEditPrompt } from '../../../electron/shared/drama/wardrobeEdit'
import { wardrobePromptIssue } from '../../../electron/shared/drama/wardrobeContext'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import type { LibraryDocument } from './librarySession'
import { assetNeedsWriting, type DramaAsset } from './model'
import type { PromptProfile } from './originalBreakdownMerge'
import { assetWritingInput, generateAssetPromptChanges, resolveWritingRules, sourceWritingProfile, type DramaImageTarget } from './promptRewrite'
import { canvasExecutionChoice, type DramaExecutionSelection } from './dramaExecutionSelection'
import type { DramaGenerationRecord } from './generation'
import type { DramaReferenceOverrides } from './generationReferences'
import { directDramaImageWriting } from './generationReferences'
import { resolveDramaImageWriting as resolveText, resolvedDramaImageWriting } from './imagePromptSelection'
import { resolveDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { getDramaStatePromptText } from '../../../electron/shared/drama/statePromptText'
import { cleanSkillWriting } from './writingReport'

export type DramaImageWriting = {
  prompt: string
  negativePrompt?: string
  /** The language selected from a recognised bilingual pair. */
  promptLanguage?: DramaPromptLanguage
  /** The complete body is already selected. Keep literal headings and user formatting. */
  verbatimPromptFields?: true
  /** When generation overrides the Skill's negative text, retain it for the next use of these writing rules. */
  skillNegativePrompt?: string | null
  profile: PromptProfile | { mode: 'asset'; source: '资产提示词' | '资产状态提示词' | '本次服装要求' | '本次造型要求' | '剧本拆解' | '图片节点 · 人物三视图' | '图片版本提示词' | '本次手动编辑' | '本次生图提示词'; fingerprint: '' }
  inputHash?: string
  promptSkillId?: string
  editedFrom?: PromptProfile
}

export function dramaWritingSource(writing: DramaImageWriting) {
  if (writing.editedFrom) return writing.editedFrom.source + ' · 本次手动编辑'
  return writing.profile.mode === 'builtin' ? '总表内置规范' : writing.profile.source
}

/** Compose only after language selection and before preview. Saved subjects and historical receipts stay intact. */
export function withGenerationDesign(doc: LibraryDocument, asset: DramaAsset, writing: DramaImageWriting): DramaImageWriting {
  if (!doc.library.visualProfile && !asset.visualProfile) return writing
  const source = writing.profile
  if (source.mode === 'asset' && source.source === '资产状态提示词' && writing.verbatimPromptFields) return writing
  if (source.mode === 'asset' && !['资产提示词', '资产状态提示词', '剧本拆解'].includes(source.source)) return writing
  const writer = source.mode === 'asset' ? sourceWritingProfile(doc.skillSource?.raw, asset) : source
  if (!isVisualWriter(writer)) return writing
  const profile = mergeVisualProfile(doc.library.visualProfile, asset.visualProfile)
  const prompt = composeStudioText(asset, {
    text: writing.prompt, structured: true, label: source.source, skill: writing.promptSkillId ?? '', state: '',
  }, profile)
  return prompt === writing.prompt ? writing : { ...writing, prompt }
}

export type ImagePromptText = Pick<DramaImageWriting, 'prompt' | 'negativePrompt'>
export type VersionPrompt = ImagePromptText & { assetId: string; mediaKey: string; fromAssetCard?: boolean }
export type StateGenerationPrompt = ImagePromptText & { assetId: string; stateLabel: string; promptLanguage?: DramaPromptLanguage }
export type StoredImagePrompt = VersionPrompt | StateGenerationPrompt

function deliveredImageWriting(record?: DramaGenerationRecord): DramaImageWriting[] {
  if (!record) return []
  // New deliveries are prepended to history. Selecting a final image does not change that order.
  return [...(record.history ?? []), record.provisional, record.selected].flatMap(image => {
    if (!image || record.turnaroundSources?.[image.mediaKey]) return []
    return record.writingByImage?.[image.mediaKey] ?? []
  })
}

function isSkillWriting(writing: DramaImageWriting | undefined): writing is DramaImageWriting & { promptSkillId: string } {
  return typeof writing?.promptSkillId === 'string' && writing.profile.mode !== 'asset' && !!writing.prompt.trim()
}

/** The last prepared result is explicit. Object keys of the older per-Skill cache have no timestamp. */
export function storedSkillSources(doc: LibraryDocument, id: string) {
  const record = doc.generation[id]
  const recent = doc.preparedImageWriting?.[id]
  const sources = new Map<string, string>()
  for (const item of [recent, record?.runTurnaroundSource ? undefined : record?.runWriting,
    ...deliveredImageWriting(record), ...Object.values(doc.preparedImageWritingBySkill?.[id] ?? {})]) {
    if (isSkillWriting(item) && !sources.has(item.promptSkillId)) sources.set(item.promptSkillId, dramaWritingSource(item))
  }
  return { sources, recent: isSkillWriting(recent) ? recent.promptSkillId : undefined }
}

export function savedDramaSkillPrompt(doc: LibraryDocument, assetId: string, skillId: string | undefined): DramaImageWriting | undefined {
  if (skillId === undefined) return
  const card = doc.library.assets.find(asset => asset.id === assetId)
  const source = card?.studio?.texts[studioKey(card.statePrompts?.[0]?.label ?? '', skillId)]
  if (card && source?.text.trim()) {
    const profile = mergeVisualProfile(doc.library.visualProfile, card.visualProfile)
    return { prompt: composeStudioText(card, source, profile), negativePrompt: source.negative,
      promptSkillId: skillId, verbatimPromptFields: true, profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' } }
  }
  const matches = (writing?: DramaImageWriting) => isSkillWriting(writing) && writing.promptSkillId === skillId
  const saved = [doc.preparedImageWritingBySkill?.[assetId]?.[skillId], doc.preparedImageWriting?.[assetId]].find(matches)
  if (saved) return cleanSkillWriting(saved)
  const record = doc.generation[assetId]
  const run = record?.runTurnaroundSource ? undefined : record?.runWriting
  const previous = [run, ...deliveredImageWriting(record)].find(matches)
  if (previous) return originalWriting(previous, previous === run ? record?.runSettings?.imageSettings?.negative_prompt : undefined)
}

export function storeDramaSkillPrompt(doc: LibraryDocument, assetId: string, writing: DramaImageWriting): LibraryDocument {
  if (!isSkillWriting(writing)) return doc
  const previous = doc.preparedImageWriting?.[assetId]
  const retained = isSkillWriting(previous) ? { [previous.promptSkillId]: previous } : undefined
  return {
    ...doc,
    preparedImageWriting: { ...doc.preparedImageWriting, [assetId]: writing },
    preparedImageWritingBySkill: { ...doc.preparedImageWritingBySkill, [assetId]: {
      ...retained, ...doc.preparedImageWritingBySkill?.[assetId], [writing.promptSkillId]: writing,
    } },
  }
}

export function stateGenerationPrompt(asset: DramaAsset, state: NonNullable<DramaAsset['statePrompts']>[number], isDefault: boolean): StateGenerationPrompt {
  const text = getDramaStatePromptText(asset, state, isDefault)
  const edited = isDefault && asset.prompt !== asset.sourcePrompt
  const useEdit = !edited && asset.category === 'character' && asset.dependencies.length > 0
  return { assetId: asset.id, stateLabel: state.label, prompt: useEdit ? text.editPrompt || text.prompt : text.prompt,
    negativePrompt: text.negativePrompt, promptLanguage: text.promptLanguage }
}

export function resolveDramaImageWriting(writing: DramaImageWriting, language: DramaPromptLanguage = 'en'): DramaImageWriting {
  return resolveText(writing, language)
}

export function applyDramaNegativePrompt(writing: DramaImageWriting, override: string, language?: DramaPromptLanguage): DramaImageWriting {
  if (language) {
    writing = resolveDramaImageWriting(writing, language)
    override = resolveDramaPromptText(override, language)
  }
  if (!override.trim() || override === writing.negativePrompt) return writing
  const updated = { ...writing, skillNegativePrompt: writing.skillNegativePrompt === undefined ? writing.negativePrompt ?? null : writing.skillNegativePrompt,
    negativePrompt: override }
  return language ? resolvedDramaImageWriting(updated) : updated
}

function originalWriting(saved: DramaImageWriting, legacyOverride?: unknown): DramaImageWriting {
  const { skillNegativePrompt, ...draft } = saved
  if (skillNegativePrompt !== undefined || (typeof legacyOverride === 'string' && !!legacyOverride.trim() && legacyOverride === saved.negativePrompt)) {
    delete draft.negativePrompt
    if (skillNegativePrompt) draft.negativePrompt = skillNegativePrompt
  }
  return cleanSkillWriting(draft)
}

function capture(prompt: string, edits: string[], profile: PromptProfile): DramaImageWriting {
  return { prompt: [...new Set([prompt, ...edits.map(text => text.trim())])].filter(Boolean).join('\n\n'), profile }
}

export async function prepareDramaImageWriting(input: {
  projectId: string; canvasId: string; preferences: CanvasAssistantPreferences
  doc: LibraryDocument; promptSkillId: string; assets: DramaAsset[]
  imageTarget?: DramaImageTarget; writingExecution?: DramaExecutionSelection
  forceRewrite?: boolean
  referenceOverrides?: DramaReferenceOverrides; outfitNotes?: Record<string, string>; outfitReferences?: DramaReferenceOverrides
  signal: AbortSignal; onStatus: (message: string) => void
  savePrompt?: (id: string, writing: DramaImageWriting) => Promise<void>
}): Promise<Map<string, DramaImageWriting>> {
  const { projectId, doc, promptSkillId, signal } = input
  const language = doc.imagePromptLanguage ?? 'en'
  const result = new Map<string, DramaImageWriting>()
  if (!input.assets.length) return result
  const writing = await resolveWritingRules({ projectId, promptSkillId, skillId: doc.skillSource?.skillId })
  signal.throwIfAborted()
  const remaining: DramaAsset[] = []
  const hashes = new Map<string, string>()
  for (const asset of input.assets) {
    const source = sourceWritingProfile(doc.skillSource?.raw, asset)
    // Source profiles on imported cards do not identify a target model or writing agent.
    // Model-specific runs can only reuse a prompt with a matching generation receipt.
    const reference = input.referenceOverrides?.[asset.id]
    const clothing = input.outfitReferences?.[asset.id]
    const card = assetWritingInput(asset, input.referenceOverrides, input.outfitNotes, input.outfitReferences, doc.library.assets, doc.library.visualProfile)
    const characterStill = asset.category === 'character' && !asset.dependencies.length && !reference && !clothing
    if (!input.forceRewrite && !('visualDesign' in card) && !characterStill && !includedProps(asset.id, doc.library.assets).length && !reference && !clothing &&
      !input.outfitNotes?.[asset.id]?.trim() && !input.imageTarget && !input.writingExecution && source && !assetNeedsWriting(asset) && source.fingerprint === writing.profile.fingerprint &&
      source.mode === writing.profile.mode && source.source === writing.profile.source &&
      (source.promptSkillId === undefined || source.promptSkillId === promptSkillId)) {
      const direct = directDramaImageWriting(asset, undefined, undefined, doc.library.assets, undefined, language)
      const signed = direct.promptLanguage || direct.negativePrompt
        ? { ...direct, profile: source }
        : asset.category === 'character' && asset.dependencies.length
          ? capture(dramaAssetImagePrompt(asset), [], source)
          : capture(wardrobeEditPrompt(asset) ?? asset.prompt, asset.dependencies.map(d => d.editPrompt), source)
      if (!wardrobePromptIssue(asset, signed.prompt, doc.library.assets)) {
        const original = { ...signed, promptSkillId }
        result.set(asset.id, resolvedDramaImageWriting(asset.prompt === asset.sourcePrompt ? cleanSkillWriting(original) : original))
        continue
      }
    }
    const bytes = new TextEncoder().encode(JSON.stringify([doc.library.title, card,
      input.imageTarget, input.writingExecution || canvasExecutionChoice(input.preferences), language, characterStill ? 'character-studio-v2' : 'skill-output-v4',
      ...(reference ? [reference.image.mediaKey] : []), ...(clothing ? [{ outfitMediaKey: clothing.image.mediaKey }] : [])]))
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    const hash = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('')
    hashes.set(asset.id, hash)
    const record = doc.generation[asset.id]
    const failedWriting = record?.status === 'failed' && !record.runTurnaroundSource ? record.runWriting : undefined
    const reusable = [doc.preparedImageWritingBySkill?.[asset.id]?.[promptSkillId], doc.preparedImageWriting?.[asset.id],
      failedWriting, ...deliveredImageWriting(record)].find(previous =>
      previous?.inputHash === hash && previous.promptSkillId === promptSkillId && !!previous.prompt.trim() &&
      !wardrobePromptIssue(asset, previous.prompt, doc.library.assets) &&
      previous.profile.mode === writing.profile.mode && previous.profile.source === writing.profile.source &&
      previous.profile.fingerprint === writing.profile.fingerprint)
    if (!input.forceRewrite && reusable) result.set(asset.id, resolvedDramaImageWriting(originalWriting(reusable, reusable === failedWriting ? record?.runSettings?.imageSettings?.negative_prompt : undefined)))
    else remaining.push(asset)
  }
  if (remaining.length) {
    await generateAssetPromptChanges({ ...input, writing, imagePromptLanguage: language, assets: remaining,
      previouslyCompleted: result.size, libraryAssets: doc.library.assets, title: doc.library.title,
      visualProfile: doc.library.visualProfile,
      onBatch: async (changes, profile) => {
        for (const { asset, prompt, editPrompt, negativePrompt, promptLanguage } of changes) {
          const prepared = resolvedDramaImageWriting({ prompt: !input.imageTarget && editPrompt && editPrompt !== prompt ? prompt + '\n\n' + editPrompt : prompt,
            ...(negativePrompt && { negativePrompt }), ...(promptLanguage && { promptLanguage }), verbatimPromptFields: true as const,
            profile, promptSkillId, inputHash: hashes.get(asset.id) })
          await input.savePrompt?.(asset.id, prepared)
          result.set(asset.id, prepared)
        }
      },
    })
  }
  signal.throwIfAborted()
  return result
}
