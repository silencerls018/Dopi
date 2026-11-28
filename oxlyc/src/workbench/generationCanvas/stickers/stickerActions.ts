import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { randomStickerRotation, readNodeStickers, type NodeSticker } from './stickerModel'
import type { StickerKind } from './stickerCatalog'
import { markStickerPlacement } from './stickerPlacementMotion'

// Each stamp, completed drag or deletion is one existing canvas undo transaction.
function changeStickers(nodeId: string, change: (stickers: NodeSticker[]) => NodeSticker[]): void {
  const store = useGenerationCanvasStore.getState()
  const node = store.nodes.find(node => node.id === nodeId)
  if (!node) return
  const current = readNodeStickers(node)
  const next = change(current)
  if (JSON.stringify(current) === JSON.stringify(next)) return
  store.updateNodes([{ nodeId, patch: { stickers: next } }])
}

export function stampNode(nodeId: string, kind: StickerKind, point: { x: number; y: number }): void {
  changeStickers(nodeId, stickers => {
    const id = crypto.randomUUID()
    markStickerPlacement(id)
    return [...stickers, { id, kind, ...point, rotation: randomStickerRotation() }]
  })
}
export function moveNodeSticker(nodeId: string, stickerId: string, point: { x: number; y: number }): void {
  changeStickers(nodeId, stickers => stickers.map(sticker => sticker.id === stickerId ? { ...sticker, ...point } : sticker))
}
export function deleteNodeSticker(nodeId: string, stickerId: string): void {
  changeStickers(nodeId, stickers => stickers.filter(sticker => sticker.id !== stickerId))
}
