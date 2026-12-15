import { basicPortraitPrompt } from './characterBases'
import type { PromptProfile } from './originalBreakdownMerge'
import type { DramaAsset, DramaStatePrompt } from './model'
import { includedProps } from './productionRules'
import { dramaAssetImagePrompt, isWardrobeEdit, referenceChange, wardrobeEditPrompt } from './wardrobeEdit'

export type PromptChange = { asset: DramaAsset; statePrompts?: DramaStatePrompt[] } & Omit<DramaStatePrompt, 'label'>
export const poolNames = { character: '人物资产', scene: '场景资产', prop: '道具资产' } as const

export function assetWritingInput(asset: DramaAsset, referenceOverrides?: Record<string, { sourceName: string }>, outfitNotes?: Record<string, string>,
  outfitReferences?: Record<string, { sourceName: string }>, libraryAssets: readonly DramaAsset[] = []) {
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

export function assetReviewPrompt(asset: DramaAsset, fields: Omit<DramaStatePrompt, 'label'>): PromptChange {
  const { prompt, negativePrompt: negative, editPrompt, ...language } = fields
  if (isWardrobeEdit(asset)) {
    const wardrobe = wardrobeEditPrompt({ ...asset, prompt, sourcePrompt: prompt,
      dependencies: asset.dependencies.map(dep => ({ ...dep, editPrompt: editPrompt || prompt, editKind: 'wardrobe' })) })
    if (!wardrobe) throw new Error('缺少具体的换装指令：' + asset.name)
    return { asset, ...language, prompt: wardrobe, editPrompt: wardrobe, ...(negative && { negativePrompt: negative }) }
  }
  if (asset.category === 'character' && editPrompt) {
    return { asset, ...language, prompt: editPrompt, editPrompt, ...(negative && { negativePrompt: negative }) }
  }
  if (asset.dependencies.length && !editPrompt) throw new Error('缺少参考图编辑提示词：' + asset.name)
  return { asset, ...language, prompt, ...(negative && { negativePrompt: negative }), ...(editPrompt && { editPrompt }) }
}

export function prepareAssetPrompt(change: PromptChange, profile: PromptProfile, hasReferences: boolean): PromptChange {
  const { asset } = change
  if (asset.category === 'character') {
    const prepare = (state: Omit<DramaStatePrompt, 'label'>) => {
      if (!hasReferences && profile.mode === 'builtin') state.prompt = basicPortraitPrompt(state.prompt, state.promptLanguage)
      if (hasReferences) {
        state.prompt = referenceChange(state.prompt) || referenceChange(state.editPrompt || '') || dramaAssetImagePrompt(asset)
        if (state.editPrompt) state.editPrompt = referenceChange(state.editPrompt) || state.prompt
        if (!state.prompt) throw new Error('本次写词缺少具体的造型或状态变化。')
      }
    }
    prepare(change)
    change.statePrompts?.forEach(prepare)
  }
  return change
}
