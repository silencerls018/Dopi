// Transient placement cues never enter project data or the undo journal.
// Consume after mounting, so hydration, copying and culling do not replay them.
const pending = new Map<string, number>()
export function markStickerPlacement(id: string): void {
  const now = Date.now()
  for (const [key, expires] of pending) if (expires < now) pending.delete(key)
  pending.set(id, now + 1000)
}
export function consumeStickerPlacement(id: string): boolean {
  const expires = pending.get(id)
  pending.delete(id)
  return expires !== undefined && expires >= Date.now()
}
