import { includedProps, includePropsInPrompt } from '../../../electron/shared/drama/productionRules'
import { inspectDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { withoutOutfitSlot } from '../../../electron/shared/drama/outfitSlot'
import { getDramaStatePromptText } from '../../../electron/shared/drama/statePromptText'
import type { DramaGenerationRecord } from './generation'
import type { DramaAsset } from './model'
import type { DramaImageWriting } from './generationWriting'
import type { DramaImageRef } from './persistence'
import { dramaAssetImagePrompt, isWardrobeEdit } from '../../../electron/shared/drama/wardrobeEdit'
import { characterLookDraft, lookRequirement } from '../../../electron/shared/drama/characterLook'
import { resolveDramaImageWriting, resolvedDramaImageWriting, selectDramaPromptText } from './imagePromptSelection'

/** A batch choice pins a particular project image, even if the source's selection later changes. */
export type DramaReferenceOverride = { image: DramaImageRef; sourceId: string | null; sourceName: string; ownVersion?: true; outfitOnly?: true }
export type DramaReferenceOverrides = Record<string, DramaReferenceOverride>
type RecordMap = Record<string, DramaGenerationRecord>
type ReferenceInput = { sourceId: string | null; sourceName: string; image?: DramaImageRef; pinned?: true; role?: 'outfit'; ownVersion?: true }

/** A photo replaces the previous wardrobe. Only notes saved for this exact photo
 * may take precedence over unresolved script details (e.g. shoes). */
export function notesForOutfitPhotos(directions: Record<string, string>, photos: DramaReferenceOverrides,
  photoNotes: Record<string, Record<string, string>>) {
  const notes = { ...directions }
  for (const [id, photo] of Object.entries(photos)) {
    const note = photoNotes[id]?.[photo.image.mediaKey]
    if (note === undefined) delete notes[id]
    else notes[id] = withoutOutfitSlot(note)
  }
  return notes
}

export function dramaOutfitPrompt(asset: DramaAsset, outfit?: string, clothingImage?: DramaReferenceOverride, english = false,
  assets: readonly DramaAsset[] = []) {
  const look = !clothingImage && characterLookDraft(asset, assets)
  const change = asset.category === 'character' && (outfit ?? (clothingImage ? lookRequirement(asset, assets, undefined, true).text : undefined))?.trim()
  if (asset.category === 'character' && clothingImage) {
    const instructions = english
      ? 'Dress the character in image 1 in the outfit from image 2. Keep the person and composition from image 1. Use image 2 only for the clothing style, color, material, pattern, and how it is worn.'
      : '为图1中的角色换上图2中的服装。沿用图1的人物和构图，图2只参考衣服的款式、颜色、材质、图案和穿法。'
    return change ? instructions + '\n' + change : instructions
  }
  if (look) return change || look.prompt
  return change ? (english ? 'Keep the person and composition from the reference image. Change only the following clothing.\n' : '沿用参考图中的人物和构图，只调整以下衣装。\n') + change : dramaAssetImagePrompt(asset)
}

export function rawDirectDramaImageWriting(asset: DramaAsset, outfit?: string, clothingImage?: DramaReferenceOverride, assets: readonly DramaAsset[] = [],
  promptDraft?: string): DramaImageWriting {
  if (clothingImage && asset.category === 'character') return {
    prompt: dramaOutfitPrompt(asset, outfit, clothingImage, false, assets), verbatimPromptFields: true,
    profile: { mode: 'asset', source: '本次服装要求', fingerprint: '' },
  }
  if (promptDraft !== undefined) return { prompt: promptDraft, profile: { mode: 'asset', source: '本次生图提示词', fingerprint: '' } }
  const prompt = includePropsInPrompt(asset, assets, dramaOutfitPrompt(asset, outfit, clothingImage, false, assets))
  const look = !clothingImage && characterLookDraft(asset, assets)
  return { prompt, profile: {
    mode: 'asset', source: look && !outfit?.trim() ? '剧本拆解' : look && !look.wardrobe ? '本次造型要求'
      : asset.category === 'character' && (outfit?.trim() || clothingImage) ? '本次服装要求' : '资产提示词', fingerprint: '',
  } }
}

export function directDramaImageWriting(asset: DramaAsset, outfit?: string, clothingImage?: DramaReferenceOverride, assets: readonly DramaAsset[] = [],
  promptDraft?: string, language: DramaPromptLanguage = 'en'): DramaImageWriting {
  const raw = rawDirectDramaImageWriting(asset, outfit, clothingImage, assets, promptDraft)
  if (clothingImage && asset.category === 'character') {
    // Only an explicitly labelled pair is a language choice. The reference
    // instruction and free-form additions form one complete provider message.
    const versions = outfit && inspectDramaPromptText(outfit)
    return versions && versions.kind === 'pair'
      ? { ...raw, prompt: dramaOutfitPrompt(asset, versions[language], clothingImage, language === 'en', assets), promptLanguage: language }
      : raw
  }
  if (promptDraft !== undefined) return resolveDramaImageWriting(raw, language, asset.name)
  const defaultState = !outfit?.trim() && !clothingImage ? asset.statePrompts?.[0] : undefined
  const saved = defaultState && getDramaStatePromptText(asset, defaultState, true)
  let promptLanguage = saved?.promptLanguage
  let selectedText = false
  const negatives = new Set<string>()
  if (saved?.negativePrompt) negatives.add(selectDramaPromptText(saved.negativePrompt, language, asset.name))
  const select = (prompt: string) => {
    const selected = resolveDramaImageWriting({ prompt }, language, asset.name)
    if (selected.promptLanguage) promptLanguage = selected.promptLanguage
    if (selected.prompt !== prompt) selectedText = true
    if (selected.negativePrompt) negatives.add(selected.negativePrompt)
    return selected.prompt
  }
  let card = asset
  if (asset.category === 'character' && (outfit?.trim() || clothingImage)) {
    if (outfit?.trim()) outfit = select(outfit)
  } else if (asset.category === 'character' && asset.dependencies.length === 1) {
    const link = asset.dependencies[0]
    const wardrobe = isWardrobeEdit(asset)
    const edited = asset.prompt !== asset.sourcePrompt && asset.prompt.trim() && (asset.sourcePrompt || wardrobe)
    if (edited || !link.editPrompt.trim() && !wardrobe && asset.prompt.trim()) {
      // This is already the user's replacement for the source instruction.
      const prompt = select(asset.prompt).trim()
      card = { ...asset, dependencies: [], prompt }
    } else {
      const editPrompt = select(link.editPrompt)
      const fallback = wardrobe && !editPrompt.trim() ? select(asset.sourcePrompt) : asset.sourcePrompt
      card = { ...asset, prompt: fallback, sourcePrompt: fallback, dependencies: [{ ...link, editPrompt, ...(wardrobe && { editKind: 'wardrobe' }) }] }
    }
  } else {
    const prompt = select(asset.prompt)
    card = { ...asset, prompt, dependencies: asset.dependencies.map(link => ({ ...link, editPrompt: select(link.editPrompt) })) }
  }
  if (!promptLanguage && !negatives.size && !selectedText) return resolvedDramaImageWriting(raw)
  const english = promptLanguage === 'en'
  let prompt = dramaOutfitPrompt(card, outfit, clothingImage, english, assets)
  const props = includedProps(asset.id, assets)
  if (english && props.length) prompt = 'Include these props in the image: ' + props.join(', ') + '.\n' + prompt
  else prompt = includePropsInPrompt(asset, assets, prompt)
  return resolvedDramaImageWriting({ ...raw, prompt, ...(promptLanguage && { promptLanguage }), ...(negatives.size ? { negativePrompt: [...negatives].join('\n\n') } : {}) })
}

/** A project default can style ordinary cards while a referenced character uses the user's outfit verbatim. */
export function planDramaPromptWriting(planned: DramaAsset[], selectedIds: readonly string[], records: RecordMap,
  overrides: DramaReferenceOverrides, outfitNotes: Record<string, string> | undefined, useDirectOutfits: boolean,
  outfitReferences?: DramaReferenceOverrides, assets: readonly DramaAsset[] = planned) {
  const notes: Record<string, string> = {}
  const skillAssets: DramaAsset[] = []
  for (const asset of planned) {
    const record = records[asset.id]
    if (record?.runId && record.status === 'running') continue
    const selectedCharacter = asset.category === 'character' && selectedIds.includes(asset.id)
    const note = selectedCharacter && (outfitNotes?.[asset.id] ??
      (outfitReferences?.[asset.id] ? lookRequirement(asset, assets, undefined, true).text : undefined))?.trim()
    if ((note || selectedCharacter && outfitReferences?.[asset.id]) && dramaReferenceInputs(asset, records, overrides).length) {
      // A clothing image is sufficient for an edit even when its optional note is empty.
      notes[asset.id] = note || ''
      if (useDirectOutfits) continue
    }
    skillAssets.push(asset)
  }
  return { notes, skillAssets }
}

export function dramaReferenceInputs(asset: DramaAsset, records: RecordMap, overrides?: DramaReferenceOverrides,
  outfitReferences?: DramaReferenceOverrides): ReferenceInput[] {
  // Older interrupted tasks can lack runReferences. Recover their recorded asset dependencies
  // without applying a new upload or node selection to an existing submission key.
  const record = records[asset.id]
  const newCharacterRun = asset.category === 'character' && !(record?.status === 'running' && record.runId)
  const override = overrides?.[asset.id]
  // Keep the requested image pinned until the plan validates its owner, project and URL.
  // Dropping an invalid pin here would silently turn an edit into a text-only generation.
  const ownImage = override?.ownVersion && !(record?.status === 'running' && record.runId)
  const chosen = (newCharacterRun || ownImage) && override
  const inputs: ReferenceInput[] = chosen ? [{ ...chosen, pinned: true }] : []
  const links = chosen && asset.dependencies.length <= 1 ? [] : asset.dependencies
  for (const link of links) {
    const image = link.sourceId ? records[link.sourceId]?.selected : records[asset.id]?.externalReferences?.[link.sourceName]
    inputs.push({ sourceId: link.sourceId, sourceName: link.sourceName, image })
  }
  const clothing = newCharacterRun && outfitReferences?.[asset.id]
  if (clothing) inputs.splice(1, 0, { ...clothing, role: 'outfit', pinned: true })
  return inputs
}

export function dramaReferenceCount(asset: DramaAsset, records: RecordMap, overrides?: DramaReferenceOverrides,
  outfitReferences?: DramaReferenceOverrides) {
  const previous = records[asset.id]
  if (previous?.status === 'running' && previous.runId && previous.runReferences) return previous.runReferences.length
  return new Set(dramaReferenceInputs(asset, records, overrides, outfitReferences).map(input => input.image?.url || input.sourceId || input.sourceName)).size
}

/** An unset upstream image can be produced by an earlier wave. Recheck uniqueness once it exists. */
export function dramaOutfitReferenceIssue(inputs: ReferenceInput[]): string | undefined {
  const outfit = inputs.find(input => input.role === 'outfit')
  if (!outfit) return
  const identity = inputs[0]
  if (identity === outfit) return '请先选一张角色原型图，再使用服装参考图'
  if (identity.image && (identity.image.mediaKey === outfit.image?.mediaKey || identity.image.url === outfit.image?.url)) {
    return '角色原型与服装参考是同一张图，请选择不同的服装参考图'
  }
}
