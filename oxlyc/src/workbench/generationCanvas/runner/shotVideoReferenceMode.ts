import type { ArchetypeMode, ModelArchetype } from '../../../config/modelArchetypes'
import { referenceInputMode } from '../nodes/controls/archetypeMeta'

const supportsShotImages = (mode: ArchetypeMode) => mode.intent !== 'single' && mode.intent !== 'firstlast' &&
  mode.slots.some(slot => slot.kind === 'image_ref')

/** Respect an explicit choice. A fresh profile may select its general image-reference mode. */
export function shotVideoReferenceMode(archetype:ModelArchetype, meta:Record<string,unknown>,
  frames:{firstFrameUrl?:unknown;lastFrameUrl?:unknown} = {}) {
  const current = referenceInputMode(archetype,meta)
  if (supportsShotImages(current)) return current
  const stored = meta.archetype as {id?:string;modeId?:string} | undefined
  if (stored?.id === archetype.id && stored.modeId) return
  return archetype.modes.find(m => supportsShotImages(m) &&
    (!frames.firstFrameUrl || m.slots.some(s=>s.kind==='first_frame')) &&
    (!frames.lastFrameUrl || m.slots.some(s=>s.kind==='last_frame')))
}
