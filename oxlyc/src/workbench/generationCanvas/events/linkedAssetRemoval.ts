import type { GenerationCanvasSnapshot } from '../model/generationCanvasTypes'
import { getActiveCanvasGestureContext } from './canvasGestureContext'
import { pushUndoSnapshot } from './canvasUndoJournal'

type Removal = { unlink: () => void; navigate: (undo: boolean) => void }
type Prepare = (before: GenerationCanvasSnapshot, nodeIds: readonly string[]) => Removal | undefined

let prepare: Prepare | undefined

export function registerLinkedAssetRemoval(handler: Prepare) {
  prepare = handler
  return () => { if (prepare === handler) prepare = undefined }
}

/** Only explicit delete actions participate. A cut, scene switch or snapshot reload is not a deletion. */
export function beginNodeRemoval(state: { readDocumentSnapshot: () => GenerationCanvasSnapshot }, ids: readonly string[]) {
  const context = getActiveCanvasGestureContext()
  if (prepare && (!context || context.source === 'user') && !context?.suppressUndoBarriers) {
    const before = state.readDocumentSnapshot()
    const removal = prepare(before, ids)
    if (removal) {
      pushUndoSnapshot(state, undefined, { before, navigate: removal.navigate })
      removal.unlink()
      removal.navigate(false)
      return
    }
  }
  pushUndoSnapshot(state)
}
