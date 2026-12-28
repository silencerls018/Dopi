import React from 'react'
import { IconArrowUpRight, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { resolveNodeVisualSize } from '../../nodes/nodeSizing'
import type { CanvasViewport } from '../canvasViewportCommitter'
import { enoughInView } from './newNodeVisibility'

type Point = { x: number; y: number }
type Props = CanvasViewport & {
  ids: ReadonlySet<string>
  nodes: ReadonlyMap<string, GenerationCanvasNode>
  collapsed: ReadonlySet<string>
  size: { width: number; height: number }
  onLocate: (point: Point) => void
}

// This remains available on small canvases and with the minimap hidden.
// Only an explicit click can move the camera. Preserve zoom and selection.
export function NewNodeLocator({ ids, nodes, collapsed, size, zoom, offset, onLocate }: Props) {
  const { t } = useTranslation()
  const [dismissed, setDismissed] = React.useState<ReadonlySet<string>>()
  const [lastJump, setLastJump] = React.useState<string>()
  const cards = React.useMemo(() => {
    const list = []
    for (const id of ids) {
      const node = nodes.get(id)
      if (!node || dismissed?.has(id) || collapsed.has(id)) continue
      const { width, height } = resolveNodeVisualSize(node)
      list.push({ id, left: node.position.x, top: node.position.y, width, height })
    }
    return list
  }, [ids, nodes, collapsed, dismissed])
  if (!size.width || !size.height) return null
  const view = { left: -offset.x / zoom, top: -offset.y / zoom, width: size.width / zoom, height: size.height / zoom }
  let count = 0
  let target: (typeof cards)[number] | undefined
  // Repeated clicks visit a batch in order even before the first card's
  // four seconds expire. Never bounce between the same last two nodes.
  const start = lastJump ? cards.findIndex((card) => card.id === lastJump) + 1 : 0
  for (let i = 0; i < cards.length; i++) {
    const card = cards[(start + i) % cards.length]
    if (enoughInView(card, view)) continue
    count++
    target ??= card
  }
  if (!target) return null
  const id = target.id
  const destination = { x: target.left + target.width / 2, y: target.top + target.height / 2 }
  const angle = Math.atan2(destination.y - view.top - view.height / 2, destination.x - view.left - view.width / 2)
  return (
    <div className="canvas-new-node-locator text-caption">
      <button
        type="button"
        onClick={() => {
          setLastJump(id)
          onLocate(destination)
        }}
      >
        <IconArrowUpRight
          aria-hidden
          size={16}
          stroke={1.5}
          style={{ transform: 'rotate(' + (angle + Math.PI / 4) + 'rad)' }}
        />
        {t('generationCommon.newNode.locate', { count })}
      </button>
      <button type="button" aria-label={t('common.close')} onClick={() => setDismissed(ids)}>
        <IconX aria-hidden size={14} stroke={1.5} />
      </button>
    </div>
  )
}
