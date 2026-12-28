import { chooseStudioText, composeStudioText, studioKey, studioPortrait, structuredWriter, type StudioText } from '../../../../electron/shared/drama/studioPrompt'
import { mergeVisualProfile } from '../../../../electron/shared/drama/visualProfile'
import { characterLookDraft } from '../../../../electron/shared/drama/characterLook'
import { assetPromptSources, existing, templateSource } from '../assetPromptSources'
import { directDramaImageWriting } from '../generationReferences'
import { stateGenerationPrompt, type DramaImageWriting } from '../generationWriting'
import { imagePromptBody } from '../imagePromptBody'
import type { LibraryDocument, LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import type { DramaReferenceOverrides } from '../generationReferences'
import { readSavedGenerationPrompt } from '../savedGenerationPromptDraft'

export type StudioGenerationSeed = {
  id: string
  prompt: string
  filmTemplate?: boolean
  references?: DramaReferenceOverrides
  imageMeta?: Record<string, unknown>
}

/** The writer uses states and usage rows, not just the caption on the open tab. */
export function studioWriterAsset(asset: DramaAsset, draft: StudioText): DramaAsset {
  const state = draft.state && asset.statePrompts?.find(s => s.label === draft.state)
  if (!state) return draft.text && draft.text !== asset.prompt ? { ...asset, prompt: draft.text } : asset
  const selected = asset.states.find(s => s.label === state.label)
  return {
    ...asset, variant: [asset.variant, state.label].filter(Boolean).join(' · '),
    states: [selected ?? { label: state.label, scenes: [] }],
    usages: selected?.scenes.length ? asset.usages.filter(use => selected.scenes.includes(use.sceneId)) : asset.usages,
    prompt: draft.text || state.prompt, statePrompts: [state],
    dependencies: state.editPrompt ? asset.dependencies.map(link => ({ ...link, editPrompt: state.editPrompt! })) : asset.dependencies,
  }
}

export function studioRecipe(doc: LibraryDocument, asset: DramaAsset, index = 0, defaultSkill = '') {
  const state = asset.statePrompts?.[index]?.label ?? ''
  const saved = assetPromptSources(doc, asset)
  const language = doc.imagePromptLanguage ?? 'en'
  const card = readSavedGenerationPrompt(doc, asset, { kind: 'asset' }, language)
  const cardId = saved.cardId ?? (saved.template ? templateSource : existing.value)
  const cardLabel = saved.sources.get(cardId) || saved.template || '资产卡原文'
  if (index) saved.sources.clear()
  const original = index && asset.statePrompts?.[index]
  if (original && (original.prompt || original.editPrompt)) saved.sources.set(cardId, cardLabel)
  if (!original && (cardId === existing.value || asset.prompt !== asset.sourcePrompt) &&
    (card.hasSaved || asset.dependencies.some(link => link.editPrompt.trim()) || characterLookDraft(asset, doc.library.assets)?.prompt)) {
    saved.sources.set(existing.value, '资产卡原文')
  }
  if (!original && saved.template) saved.sources.set(templateSource, saved.template)
  for (const entry of Object.values(asset.studio?.texts ?? {})) {
    if (entry.state !== state) continue
    if (entry.text.trim()) saved.sources.set(entry.skill, entry.label)
    else saved.sources.delete(entry.skill)
  }
  const fallback = original ? cardId : saved.preferred ?? (saved.sources.has(existing.value) ? existing.value : defaultSkill)
  // Legacy selections can point at the direct-generation mode even when it
  // contains only the writer's unchanged original. Open that writer instead.
  const selected = asset.studio?.choices[JSON.stringify(state)] ?? fallback
  const skill = selected === existing.value && !saved.sources.has(existing.value) && saved.sources.has(cardId)
    ? cardId : selected
  const custom = asset.studio?.texts[studioKey(state, skill)]
  function read(): StudioText {
    const label = saved.sources.get(skill) || (skill ? '自定义 Skill' : '总表规则')
    const structured = structuredWriter(skill, label) || skill === existing.value && saved.cardId === undefined && !saved.template
    let text = '', negative: string | undefined
    if (original) {
      if (skill === cardId) {
        const version = stateGenerationPrompt(asset, original, false)
        text = version.prompt
        negative = version.negativePrompt
      }
    } else {
      const row = skill === existing.value ? card : readSavedGenerationPrompt(doc, asset,
        skill === templateSource ? { kind: 'template' } : { kind: 'skill', id: skill }, language)
      text = row.prompt
      negative = row.negativePrompt
      if ((skill === existing.value || skill === cardId && !row.original?.promptSkillId) && asset.dependencies.length) {
        try {
          const direct = directDramaImageWriting(asset, undefined, undefined, doc.library.assets, undefined, language)
          text = direct.prompt || text
          negative = direct.negativePrompt ?? negative
        } catch {
          // Preserve the original for manual language selection in the editor.
          text ||= asset.dependencies.map(link => link.editPrompt).filter(Boolean).join('\n')
        }
      }
    }
    return { skill, state, label, text, negative, structured }
  }
  const item = custom ? studioPortrait(asset, custom) : read()
  if (item.text.trim()) saved.sources.set(skill, item.label)
  else saved.sources.delete(skill)
  // An unbound original stays accessible in the prompt pane, never as a Skill.
  const hasOriginal = saved.sources.delete(existing.value)
  const originalKind = !hasOriginal ? undefined
    : asset.studio?.texts[studioKey(state, existing.value)] || asset.prompt !== asset.sourcePrompt ? 'manual'
    : doc.importedBreakdown ? 'imported' : asset.dependencies.length ? 'derived' : 'unknown'
  const profile = mergeVisualProfile(doc.library.visualProfile, asset.visualProfile)
  const prompt = composeStudioText(asset, item, profile)
  const writing: DramaImageWriting = {
    prompt, negativePrompt: item.negative || undefined, verbatimPromptFields: true,
    profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' },
  }
  return { saved, skill, item, originalKind, profile, writing, full: imagePromptBody(writing) }
}

export function updateStudioAsset(session: LibrarySession, asset: DramaAsset, transform: (live: DramaAsset) => DramaAsset) {
  return session.update(doc => {
    if (!doc) throw new Error('请重新载入资产库。')
    const live = doc.library.assets.find(a => a.id === asset.id && !a.archived)
    if (!live) throw new Error('这项资产已移除。')
    const updated = transform(live)
    return { ...doc, library: { ...doc.library, assets: doc.library.assets.map(a => a === live ? updated : a) } }
  })
}

export function saveStudioText(session: LibrarySession, asset: DramaAsset, state: string, skill: string, next?: StudioText) {
  return updateStudioAsset(session, asset, live => {
    const key = studioKey(state, skill)
    if (next && (asset.prompt !== live.prompt || JSON.stringify(live.studio?.texts[key]) !== JSON.stringify(asset.studio?.texts[key]))) {
      throw new Error('提示词已在其他位置更新，请核对后再保存。')
    }
    return { ...live, studio: chooseStudioText(live.studio, state, skill, next) }
  })
}
