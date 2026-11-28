import { isStickerKind, type StickerKind } from './stickerCatalog'

export type NodeSticker = { id: string; kind: StickerKind; x: number; y: number; rotation?: number }
const clamp = (value: number) => Math.max(0, Math.min(1, value))
export const MAX_STICKER_ROTATION = 15
export function randomStickerRotation(random: () => number = Math.random): number {
  return Math.round((clamp(random()) * 2 - 1) * MAX_STICKER_ROTATION * 10) / 10
}

export function normalizeNodeStickers(value: unknown): NodeSticker[] {
  if (!Array.isArray(value)) return []
  const ids = new Set<string>()
  return value.flatMap((item): NodeSticker[] => {
    if (!item || typeof item !== 'object' || typeof item.id !== 'string' || !item.id
      || ids.has(item.id) || !isStickerKind(item.kind)
      || typeof item.x !== 'number' || !Number.isFinite(item.x)
      || typeof item.y !== 'number' || !Number.isFinite(item.y)) return []
    ids.add(item.id)
    return [{ id: item.id, kind: item.kind, x: clamp(item.x), y: clamp(item.y),
      ...(typeof item.rotation === 'number' && Number.isFinite(item.rotation)
        ? { rotation: Math.max(-MAX_STICKER_ROTATION, Math.min(MAX_STICKER_ROTATION, item.rotation)) } : {}),
    }]
  })
}

export function stickerPoint(clientX: number, clientY: number, rect: { left: number; top: number; width: number; height: number }): { x: number; y: number } {
  return { x: clamp((clientX - rect.left) / Math.max(1, rect.width)), y: clamp((clientY - rect.top) / Math.max(1, rect.height)) }
}

export function readNodeStickers(node: { stickers?: unknown }): NodeSticker[] {
  return normalizeNodeStickers(node.stickers)
}
