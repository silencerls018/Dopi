import React from 'react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { readNodeStickers, type NodeSticker } from './stickerModel'
import { deleteNodeSticker, moveNodeSticker } from './stickerActions'
import { StickerArt } from './StickerArt'
import { consumeStickerPlacement } from './stickerPlacementMotion'
import './stickers.css'

function Sticker({ nodeId, sticker, readOnly }: { nodeId: string; sticker: NodeSticker; readOnly: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const rootRef = React.useRef<HTMLDivElement>(null)
  const [fresh, setFresh] = React.useState(false)
  React.useLayoutEffect(() => {
    if (consumeStickerPlacement(sticker.id)) setFresh(true)
  }, [sticker.id])
  React.useEffect(() => {
    if (!fresh) return
    const timer = window.setTimeout(() => setFresh(false), 520)
    return () => window.clearTimeout(timer)
  }, [fresh])
  const dragRef = React.useRef<{ pointerId: number; clientX: number; clientY: number; x: number; y: number; nextX: number; nextY: number } | null>(null)
  const resetPreview = React.useCallback(() => {
    dragRef.current = null
    const root = rootRef.current
    if (root) {
      root.style.left = `${sticker.x * 100}%`
      root.style.top = `${sticker.y * 100}%`
      delete root.dataset.dragging
    }
  }, [sticker.x, sticker.y])
  React.useEffect(() => {
    window.addEventListener('blur', resetPreview)
    return () => window.removeEventListener('blur', resetPreview)
  }, [resetPreview])
  const remove = () => deleteNodeSticker(nodeId, sticker.id)
  return <div ref={rootRef} className="canvas-node-sticker" data-sticker-id={sticker.id} data-sticker-kind={sticker.kind}
    data-sticker-fresh={fresh ? 'true' : undefined} data-sticker-rotation={sticker.rotation ?? -8}
    data-canvas-pointer-lock="true" style={{ left: `${sticker.x * 100}%`, top: `${sticker.y * 100}%`, '--sticker-angle': `${sticker.rotation ?? -8}deg` } as React.CSSProperties}
    onPointerDown={event => event.stopPropagation()} onPointerMove={event => event.stopPropagation()}
    onPointerUp={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
    onDoubleClick={event => event.stopPropagation()}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
    onKeyDown={event => {
      if (readOnly) return
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault(); event.stopPropagation(); remove()
      } else if (event.key === 'Escape') {
        event.preventDefault(); event.stopPropagation(); resetPreview(); (event.target as HTMLElement).blur()
      } else if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation()
        const step = event.shiftKey ? 0.05 : 0.01
        moveNodeSticker(nodeId, sticker.id, {
          x: Math.max(0, Math.min(1, sticker.x + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0))),
          y: Math.max(0, Math.min(1, sticker.y + (event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0))),
        })
      }
    }}>
    <button type="button" className="canvas-node-sticker__stamp" disabled={readOnly}
      aria-label={t('canvasStickers.move', { name: t(`canvasStickers.names.${sticker.kind}`) })}
      onPointerDown={event => {
        if (readOnly || event.button !== 0) return
        setFresh(false)
        event.preventDefault(); event.stopPropagation(); event.currentTarget.focus()
        dragRef.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY, x: sticker.x, y: sticker.y, nextX: sticker.x, nextY: sticker.y }
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => {
        const drag = dragRef.current
        const root = rootRef.current
        const node = root?.closest<HTMLElement>('.generation-canvas-v2-node')
        if (!drag || drag.pointerId !== event.pointerId || !root || !node) return
        const rect = node.getBoundingClientRect()
        drag.nextX = Math.max(0, Math.min(1, drag.x + (event.clientX - drag.clientX) / Math.max(1, rect.width)))
        drag.nextY = Math.max(0, Math.min(1, drag.y + (event.clientY - drag.clientY) / Math.max(1, rect.height)))
        root.style.left = `${drag.nextX * 100}%`; root.style.top = `${drag.nextY * 100}%`; root.dataset.dragging = 'true'
      }}
      onPointerUp={event => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        dragRef.current = null
        if (rootRef.current) delete rootRef.current.dataset.dragging
        moveNodeSticker(nodeId, sticker.id, { x: drag.nextX, y: drag.nextY })
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
      }} onPointerCancel={resetPreview} onLostPointerCapture={() => { if (dragRef.current) resetPreview() }}>
      <StickerArt kind={sticker.kind} surface="stamp" />
    </button>
    {fresh ? <span className="canvas-node-sticker__burst" aria-hidden="true"><i /><i /><i /><i /></span> : null}
    {!readOnly ? <button type="button" className="canvas-node-sticker__delete" aria-label={t('canvasStickers.remove')}
      onClick={remove}>×</button> : null}
  </div>
}

export const NodeStickers = React.memo(function NodeStickers({ node, readOnly = false }: { node: GenerationCanvasNode; readOnly?: boolean }): React.JSX.Element | null {
  const stickers = readNodeStickers(node)
  if (!stickers.length) return null
  return <div className="canvas-node-stickers">
    {stickers.map(sticker => <Sticker key={sticker.id} nodeId={node.id} sticker={sticker} readOnly={readOnly} />)}
  </div>
})
