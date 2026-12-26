import type { ClientPathStatus, NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'

// Settings and chat can be open together. Both must discard the old client's
// verification when its executable changes, without starting the new program.
type Listener = (client: NativeCanvasAgent, path: ClientPathStatus, changed: boolean) => void
const listeners = new Set<Listener>()
let dialogOpen = false
export const isCanvasPathDialogOpen = () => dialogOpen
export function setCanvasPathDialogOpen(open: boolean) { dialogOpen = open }
export function onCanvasClientPath(listener: Listener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function publishCanvasClientPath(client: NativeCanvasAgent, path: ClientPathStatus, changed: boolean) {
  for (const listener of listeners) listener(client, path, changed)
}
