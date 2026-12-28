import { acceptAttrForKinds } from '../../../../electron/assets/mediaTypes'
import { isRetiredCanvasKind } from '../../../../electron/shared/canvasControl'
import { SCRIPT_FILE_ACCEPT } from '../../../../electron/shared/scriptFiles'
import type { GenerationNodeKind } from './generationCanvasTypes'

const AUDIO_KINDS: GenerationNodeKind[] = ['audio']
const IMAGE_KINDS: GenerationNodeKind[] = ['image', 'whiteboard']

/** Reserved built-in IDs, never display names: custom groups keep the full canvas. */
export function categoryCreationKinds(categoryId?: string): GenerationNodeKind[] | undefined {
  if (categoryId === 'audio') return AUDIO_KINDS
  if (categoryId === 'cast' || categoryId === 'scene' || categoryId === 'prop') return IMAGE_KINDS
  return undefined
}

export function categoryAllowsCreation(categoryId: string | undefined, kind: string | null): boolean {
  if (isRetiredCanvasKind(kind)) return false
  const kinds = categoryCreationKinds(categoryId)
  return !kinds || kinds.some((allowed) => allowed === kind)
}

export function categoryDefaultCreationKind(categoryId?: string): 'image' | 'audio' {
  return categoryId === 'audio' ? 'audio' : 'image'
}

export function categoryUploadAccept(categoryId?: string): string {
  const media = acceptAttrForKinds(categoryId === 'audio' ? ['audio'] : categoryCreationKinds(categoryId) ? ['image'] : ['image', 'video', 'audio'])
  return categoryAllowsCreation(categoryId, 'text') ? media + ',' + SCRIPT_FILE_ACCEPT : media
}

export function categoryImportRestrictionKey(categoryId?: string): string {
  if (!categoryCreationKinds(categoryId)) return 'generationCommon.canvas.noImportableAssets'
  return categoryId === 'audio' ? 'generationCommon.canvas.audioGroupOnly' : 'generationCommon.canvas.imageGroupOnly'
}
