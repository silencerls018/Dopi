import { createContext } from 'react'
import { isProductionAsset } from '../../../../electron/shared/drama/productionRules'
import type { DramaReferenceOverride } from '../generation'
import type { LibraryDocument } from '../librarySession'
import type { DramaAsset } from '../model'
import type { DramaImageRef } from '../persistence'
import type { useDramaImageParameters } from '../useDramaImageParameters'

export type StudioSelection = {
  shown?: string
  reference?: DramaReferenceOverride
  bases?: DramaImageRef[]
}

type StudioDraft = {
  projectId: string
  selection: StudioSelection
  parameters: ReturnType<typeof useDramaImageParameters>['draft']
}

/** The writer can reorder the states without changing their identity. */
export function studioSlot(asset: DramaAsset, index = 0) {
  return JSON.stringify([asset.category, asset.subjectId, asset.id, asset.statePrompts?.[index]?.label ?? ''])
}

export class StudioDrafts {
  private readonly slots = new Map<string, StudioDraft>()

  read(projectId: string, slot: string) {
    const draft = this.slots.get(slot)
    return draft?.projectId === projectId ? draft : undefined
  }

  remember(slot: string, draft: StudioDraft) {
    const { selection, parameters } = draft
    if (selection.shown || selection.reference || selection.bases?.length || parameters.edited) this.slots.set(slot, draft)
    else this.slots.delete(slot)
  }

  retain(assets: DramaAsset[]) {
    if (!this.slots.size) return
    const live = new Set<string>()
    for (const asset of assets) {
      if (!isProductionAsset(asset) || asset.userDeleted) continue
      const count = asset.statePrompts?.length || 1
      for (let index = 0; index < count; index++) live.add(studioSlot(asset, index))
    }
    for (const slot of this.slots.keys()) if (!live.has(slot)) this.slots.delete(slot)
  }
}

export const StudioDraftContext = createContext<StudioDrafts | null>(null)

/** A changed pin must be explicitly cleared or reselected. Never substitute a new final or a text-only request. */
export function studioReferenceValid(projectId: string, asset: DramaAsset, doc: LibraryDocument, pin: DramaReferenceOverride) {
  const { image, sourceId, ownVersion } = pin
  if (image.projectId !== projectId || !image.url || !image.mediaKey) return false
  if (sourceId === null) return !ownVersion && asset.category === 'character'
  const record = doc.generation[sourceId]
  if (!record) return false
  const same = (ref?: DramaImageRef) => ref?.projectId === projectId && ref.mediaKey === image.mediaKey && ref.url === image.url
  if (ownVersion) return sourceId === asset.id && [record.selected, record.provisional, ...record.history].some(same)
  return asset.category === 'character' && sourceId !== asset.id && same(record.selected) &&
    doc.library.assets.some(a => a.id === sourceId && a.category === 'character' && isProductionAsset(a) && !a.userDeleted)
}
