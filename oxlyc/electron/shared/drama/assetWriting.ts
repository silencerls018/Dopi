import { mergeVisualProfile, visualWritingContext, type DramaVisualProfile } from './visualProfile'
import { buildFilmPrompt } from './filmTemplate'
import { lookRequirement } from './characterLook'
import { resolveWardrobeContext, wardrobePromptIssue } from './wardrobeContext'
import type { PromptProfile } from './originalBreakdownMerge'
import type { DramaAsset, DramaStatePrompt } from './model'
import { includedProps } from './productionRules'
import { dramaAssetImagePrompt, isWardrobeEdit, referenceChange, wardrobeEditPrompt, withWardrobeIdentity } from './wardrobeEdit'
import { imagePromptBody } from './imagePromptBody'
import { isUserPromptTemplate } from './importedPromptProfile'

export type PromptChange = { asset: DramaAsset; statePrompts?: DramaStatePrompt[] } & Omit<DramaStatePrompt, 'label'>
export const poolNames = { character: '人物资产', scene: '场景资产', prop: '道具资产' } as const

export function assetWritingInput(asset: DramaAsset, referenceOverrides?: Record<string, { sourceName: string }>, outfitNotes?: Record<string, string>,
  outfitReferences?: Record<string, { sourceName: string }>, libraryAssets: readonly DramaAsset[] = [], visualProfile?: DramaVisualProfile) {
  const wardrobe = wardrobeEditPrompt(asset)
  const chosen = asset.category === 'character' && referenceOverrides?.[asset.id]
  const clothing = asset.category === 'character' && outfitReferences?.[asset.id]
  const { look, issue, text } = lookRequirement(asset, libraryAssets, outfitNotes?.[asset.id], !!clothing)
  const direction = (clothing ? text : outfitNotes?.[asset.id])?.trim()
  const outfit = asset.category === 'character' && (chosen || asset.dependencies.length) && direction
  const supplied = outfitNotes?.[asset.id] !== undefined
  const appearance = look && !look.wardrobe && !clothing
  const instruction = clothing ? '沿用图1的人物身份和构图，换上图2的服装。' : look ? (supplied ? outfit || '' : look.prompt) : undefined
  const references = asset.dependencies.map(d => ({ name: d.sourceName, editPrompt: instruction ?? wardrobe ?? d.editPrompt }))
  if (chosen) {
    const source = { name: chosen.sourceName, editPrompt: outfit || (references.length === 1 ? references[0].editPrompt : '') || '保持原型图中的人物身份' }
    if (references.length === 1) references[0] = source
    else references.unshift(source)
  }
  if (clothing) references.splice(1, 0, { name: clothing.sourceName, editPrompt: '图2是服装参考。将其服装换到图1的人物身上，仅取服装款式、材质、颜色、图案与穿法。' })
  return {
    id: asset.id, category: poolNames[asset.category], name: asset.canonicalName, displayName: asset.name,
    ...visualWritingContext(visualProfile, asset),
    ...(asset.ageStage && { ageStage: asset.ageStage }),
    ...(asset.identityFeatures && { identityFeatures: asset.identityFeatures }),
    subject: asset.subject, variant: asset.variant, states: asset.states, currentPrompt: clothing ? '' : chosen && !asset.dependencies.length ? outfit || asset.variant || ''
      : look ? '' : asset.category === 'character' ? dramaAssetImagePrompt(asset) : asset.prompt,
    ...(wardrobe !== undefined && { edit_kind: 'wardrobe' }),
    ...(chosen && { characterReference: chosen.sourceName }),
    ...(clothing && { referenceImageRoles: { image1: '角色原型，沿用人物身份与构图', image2: '服装参考，只使用衣服，不采用穿衣者身份或背景' } }),
    ...(direction && !outfit && { requestedImage: direction }),
    ...(outfit && appearance && { requestedLook: outfit }),
    ...(outfit && !appearance && { requestedOutfit: outfit }),
    ...(issue && { wardrobeIssue: issue }),
    ...(look?.prompt && !supplied && !clothing && { breakdownLook: look.prompt }),
    ...(asset.propProduction?.reason && { productionReason: asset.propProduction.reason }),
    ...(asset.productionNote && { productionNote: asset.productionNote }),
    uses: asset.usages, references, includedProps: includedProps(asset.id, libraryAssets),
  }
}

export function assetReviewPrompt(asset: DramaAsset, fields: Omit<DramaStatePrompt, 'label'>, profile?: PromptProfile): PromptChange {
  const { prompt, negativePrompt: negative, editPrompt, ...language } = fields
  if (isWardrobeEdit(asset)) {
    const wardrobe = editPrompt || prompt
    if (!wardrobe.trim()) throw new Error('缺少具体的换装指令：' + asset.name)
    return { asset, ...language, prompt: isUserPromptTemplate(profile) && prompt.trim() ? prompt : wardrobe,
      editPrompt: wardrobe, ...(negative && { negativePrompt: negative }) }
  }
  if (asset.dependencies.length && !editPrompt) throw new Error('缺少参考图编辑提示词：' + asset.name)
  return { asset, ...language, prompt, ...(negative && { negativePrompt: negative }), ...(editPrompt && { editPrompt }) }
}

export function prepareAssetPrompt(change: PromptChange, profile: PromptProfile, hasReferences: boolean,
  assets: readonly DramaAsset[] = [], visual?: DramaVisualProfile): PromptChange {
  const { asset } = change
  if (asset.category === 'character') {
    const concrete = (text: string) => {
      const result = resolveWardrobeContext(asset, text, assets)
      const issue = result.wardrobeIssue || wardrobePromptIssue(asset, result.prompt, assets)
      if (issue) throw new Error('「' + asset.name + '」' + issue)
      return result.prompt
    }
    const prepare = (state: Omit<DramaStatePrompt, 'label'>) => {
      // Only built-in templates need portrait boilerplate stripped. A custom Skill owns every clause.
      if (hasReferences && profile.mode === 'builtin') {
        state.prompt = referenceChange(state.editPrompt || state.prompt) || dramaAssetImagePrompt(asset)
        if (state.editPrompt) state.editPrompt = referenceChange(state.editPrompt) || state.prompt
        if (!state.prompt) throw new Error('本次写词缺少具体的造型或状态变化。')
      }
      state.prompt = concrete(state.prompt)
      if (state.editPrompt) state.editPrompt = concrete(state.editPrompt)
      if (hasReferences && profile.mode === 'builtin' && isWardrobeEdit(asset)) {
        state.prompt = withWardrobeIdentity(state.prompt)
        if (state.editPrompt) state.editPrompt = withWardrobeIdentity(state.editPrompt)
      }
    }
    prepare(change)
    change.statePrompts?.forEach(prepare)
  }
  // Older writers returned two fields. Combine them only after selecting
  // the actual portrait or edit instruction, once for each state.
  for (const state of [change, ...(change.statePrompts ?? [])]) {
    if (profile.mode === 'builtin' && !hasReferences) {
      state.prompt = buildFilmPrompt(asset, state.prompt, mergeVisualProfile(visual, asset.visualProfile), state.promptLanguage)
    }
    if (!state.negativePrompt) continue
    const prompt = imagePromptBody(state)
    if (state.editPrompt === state.prompt) state.editPrompt = prompt
    state.prompt = prompt
    delete state.negativePrompt
  }
  return change
}
