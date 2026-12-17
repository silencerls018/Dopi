import { isCreativeProvider } from './creativeMediaContract'
import { creativeMediaArchetype } from './creativeMediaSchema'
import { resolveSyncedLibtvArchetype } from './libtvSchema'
import { isMediaCliProvider } from './mediaCliContract'
import { mediaCliArchetype } from './mediaCliSchema'
import { updreamArchetype } from './updreamSchema'
import { oiioiiArchetype } from './oiioiiSchema'
import { tapnowArchetype } from './tapnowSchema'
import { promptedImageMode, promptedImageSlot, type ImageTaskKind } from './promptedImageKinds'
import { LIBTV_CURATED_MODELS } from './libtv'
import { ARCHETYPE_IMAGE_TASK_KINDS } from './archetypeImageTaskKinds.generated'
import { isJsonRecord } from '../jsonUtils'
import type { Model } from './types'

export const hasSharedCliImageRoute = (vendor: string, modelKey: string) =>
  vendor === 'libtv-live' || (vendor === 'updream' && modelKey.startsWith('updream-image-')) || vendor === 'oiioii' || vendor === 'tapnow' || isMediaCliProvider(vendor) || isCreativeProvider(vendor)

export function syncedCliImageProfile(vendor: string, modelKey: string, meta: unknown) {
  if (vendor === 'libtv-live') return resolveSyncedLibtvArchetype(modelKey, meta)
  if (vendor === 'updream') return updreamArchetype(modelKey, meta)
  if (vendor === 'oiioii') return oiioiiArchetype(modelKey, meta)
  if (vendor === 'tapnow') return tapnowArchetype(modelKey, meta)
  if (isMediaCliProvider(vendor)) {
    if (!isJsonRecord(meta) || !isJsonRecord(meta.mediaCliModel) || meta.mediaCliModel.provider !== vendor) return null
    return mediaCliArchetype(modelKey, meta)
  }
  if (isCreativeProvider(vendor)) {
    if (!isJsonRecord(meta) || !isJsonRecord(meta.creativeModel) || meta.creativeModel.provider !== vendor) return null
    return creativeMediaArchetype(modelKey, meta)
  }
  return null
}

export function seededLibtvImageKinds(modelKey: string, meta: unknown): ImageTaskKind[] {
  if (isJsonRecord(meta) && meta.libtvSchema) return []
  const seed = LIBTV_CURATED_MODELS.find(row => row.modelKey === modelKey && row.kind === 'image')
  return seed ? ARCHETYPE_IMAGE_TASK_KINDS[seed.archetypeId] ?? [] : []
}

/** Bind a shot's verified canvas references to the same mode and slots as the catalogue advertises. */
export function shotCliImageParams(model: Model | undefined, references: string[]): Record<string, unknown> {
  if (!model?.enabled || model.kind !== 'image') throw new Error('所选生图模型已不可用，请重新选择。')
  const kind = references.length ? 'image_edit' : 'text_to_image'
  const profile = syncedCliImageProfile(model.vendorKey, model.modelKey, model.meta)
  if (!profile && model.vendorKey === 'libtv-live' && seededLibtvImageKinds(model.modelKey, model.meta).includes(kind)) {
    // The shipped LibTV profiles all use this image slot; runtime applies their per-model defaults.
    return references.length ? { modeType: 'image2image', libtv_images: references, count: 1 } : { count: 1 }
  }
  const mode = profile && promptedImageMode(profile, kind, references.length)
  if (!mode) throw new Error('所选模型当前不支持本镜需要的生图模式或参考图数量。')
  const wire: Record<string, unknown> = { ...mode.fixedParams }
  for (const control of mode.params) {
    if (control.key === 'count') wire.count = 1
    else if (control.defaultValue !== undefined) wire[control.key] = control.defaultValue
  }
  if (references.length) {
    const slot = promptedImageSlot(mode.slots, references.length)
    if (!slot) throw new Error('所选模型没有可用的参考图槽。')
    wire[slot.inputKey] = references
  }
  return wire
}
