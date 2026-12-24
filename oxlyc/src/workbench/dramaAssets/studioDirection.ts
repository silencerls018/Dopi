import { lookRequirement } from '../../../electron/shared/drama/characterLook'
import type { DramaAsset } from './model'
import type { LibraryDocument } from './librarySession'
import { dramaReferenceInputs, type DramaReferenceOverrides } from './generationReferences'
import type { DramaImageWriting } from './generationWriting'

export function isPortraitCandidate(other: DramaAsset, doc: LibraryDocument, projectId: string) {
  const image = doc.generation[other.id]?.selected
  return !other.archived && !other.userDeleted && !other.identityReview && image?.url && image.projectId === projectId ? image : undefined
}

export function isSameCharacter(asset: DramaAsset, other: DramaAsset) {
  return other.id === asset.id || (other.category === 'character' && !!asset.subjectId?.trim() && other.subjectId === asset.subjectId)
}

/** Previewing a suggested portrait does not make it an input to a paid image edit. */
export function studioDirection(
  asset: DramaAsset, doc: LibraryDocument, projectId: string, overrides: DramaReferenceOverrides, note: string | undefined, needsBase = false,
) {
  const inputs = dramaReferenceInputs(asset, doc.generation, overrides)
  const missing = inputs.some(input => !input.image?.url)
  const suggestion = asset.category === 'character' && !asset.identityReview && !inputs.some(input => input.image?.url) &&
    doc.library.assets.some(other => isSameCharacter(asset, other) && isPortraitCandidate(other, doc, projectId))
  const { text, issue: wardrobeIssue } = lookRequirement(asset, doc.library.assets, note)
  const reselectBase = needsBase && !inputs.length && !!note?.trim()
  const issue = wardrobeIssue || (reselectBase ? '请重新选用底图' : missing && suggestion ? '点击参考图选用底图' : missing ? '参考图就绪后可直接生成'
    : !text.trim() ? '输入一句话即可直接生成' : '')
  const hint = reselectBase ? '重新选图，或输入新词按文字生成' : missing && suggestion ? '点左侧图片选用底图' : missing ? '需先制作关联底图'
    : inputs.length ? note === undefined ? '只需描述想改的地方' : '草稿自动保存' : '无底图 · 按文字生成新图'
  return { issue, hint, text, suggestion, wardrobeIssue, reselectBase, manual: !!note?.trim() }
}

export function verbatimDirection(text: string): DramaImageWriting {
  return { prompt: text, verbatimPromptFields: true, profile: { mode: 'asset', source: '本次生图提示词', fingerprint: '' } }
}
