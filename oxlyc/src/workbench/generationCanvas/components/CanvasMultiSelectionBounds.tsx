import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { IconPlus } from '../../../vendor/tablerIcons'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeVisualTagMenu } from '../nodes/NodeVisualTagMenu'
import { useNodeConnectionDrag } from '../nodes/useNodeConnectionDrag'

type Bounds = { minX: number; minY: number; width: number; height: number }

export function CanvasMultiSelectionBounds({
  bounds,
  selectedNodeIds,
  padding,
  disabled,
  onPointerDown,
}: {
  bounds: Bounds | null
  selectedNodeIds: string[]
  padding: number
  disabled: boolean
  onPointerDown: React.PointerEventHandler<HTMLDivElement>
}): JSX.Element | null {
  useTranslation()
  const menu = useNodeVisualTagMenu({ nodeIds: selectedNodeIds, disabled })
  const startConnectionDrag = useNodeConnectionDrag(selectedNodeIds[0] || '')
  if (!bounds || selectedNodeIds.length <= 1) return null
  return (
    <>
      <div className="generation-canvas-v2__selection-bounds" style={{ transform: `translate(${Math.round(bounds.minX - padding)}px, ${Math.round(bounds.minY - padding)}px)`, width: Math.round(bounds.width + padding * 2), height: Math.round(bounds.height + padding * 2) }} onPointerDown={onPointerDown} onContextMenu={menu.onContextMenu}>
        {!disabled ? (['left', 'right'] as const).map(side => <button key={side} type="button" data-selection-connection={side}
          className="generation-canvas-v2__selection-connection"
          style={{ [side]: -15 }} aria-label={side === 'right' ? uiText('connectSelectedOutputs') : uiText('connectSelectedInputs')} title={side === 'right' ? uiText('dragToConnectTheSelectedNodesToA') : uiText('dragToConnectASourceToTheSelected')}
          onPointerDown={event => startConnectionDrag(event, side)}
          onClick={event => { event.stopPropagation(); if (event.detail === 0) useGenerationCanvasStore.getState().startConnection(selectedNodeIds[0], side) }}
          onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}><IconPlus size={16} /></button>) : null}
      </div>
      {menu.menu}
    </>
  )
}
