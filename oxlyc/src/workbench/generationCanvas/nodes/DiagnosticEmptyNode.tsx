import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useNodeDragResize } from './useNodeDragResize'
import { getNodeSizeBounds, resolveNodeVisualSize } from './nodeSizing'

/** Diagnostic replacement, not a normal node. No media, editor or node-body hooks. */
export const DiagnosticEmptyNode = React.memo(function DiagnosticEmptyNode({ node, readOnly }: {
  node: GenerationCanvasNode; readOnly: boolean
}): React.JSX.Element {
  useTranslation()
  const state = useGenerationCanvasStore.getState()
  const visualSize = resolveNodeVisualSize(node)
  const drag = useNodeDragResize({
    node, readOnly, selected: false, isMultiSelectActive: false,
    visualSize, sizeBounds: getNodeSizeBounds(node.kind, node.meta),
    selectNode: state.selectNode, captureHistory: state.captureHistory,
    moveNode: state.moveNode, moveSelectedNodes: state.moveSelectedNodes,
    updateNode: state.updateNode, commitPersistedChange: state.commitPersistedChange,
  })
  return <div className="generation-canvas-v2-node" data-node-id={node.id} data-diagnostic-empty-node="true"
    style={{ width: visualSize.width, height: visualSize.height, transform: `translate(${node.position.x}px, ${node.position.y}px)`, color: 'var(--oxlyc-ink)', overflow: 'hidden', padding: 12 }}
    onPointerDown={drag.handlePointerDown} onPointerMove={drag.handlePointerMove}
    onPointerUp={drag.handlePointerUp} onPointerCancel={drag.handlePointerUp}>
    {uiText('emptyNodeTest', { value1: node.title || node.id })}
  </div>
})
