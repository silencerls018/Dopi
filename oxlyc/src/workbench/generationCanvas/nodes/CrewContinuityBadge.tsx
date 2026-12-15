import { useTranslation } from 'react-i18next'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { FOCUS_GENERATION_NODE_EVENT } from './nodeSizing'

function continuity(node: GenerationCanvasNode) {
  const data = node.meta?.crewContinuity as {sequence?: unknown; previousNodeId?: unknown} | undefined
  if (node.kind !== 'video' || node.meta?.crewSuperseded || node.derivedFrom
    || node.meta?.classificationMirrorOf || node.meta?.projectReferenceProxy
    || typeof node.meta?.crewItemId !== 'string' || !node.meta.crewItemId.startsWith('unit:')
    || typeof data?.sequence !== 'number' || !Number.isSafeInteger(data.sequence) || data.sequence < 1) return
  return {sequence: data.sequence, previousNodeId: data.previousNodeId}
}

function crewPredecessor(node: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[]) {
  const current = continuity(node)
  if (!current || typeof current.previousNodeId !== 'string' || current.sequence < 2) return
  const previous = nodes.find(other => other.id === current.previousNodeId)
  if (!previous || previous.id === node.id || previous.meta?.crewItemId === node.meta?.crewItemId
    || continuity(previous)?.sequence !== current.sequence - 1) return
  for (const key of ['crewKey', 'crewSceneId', 'crewRunId']) {
    const value = node.meta?.[key]
    if (typeof value !== 'string' || !value || value !== previous.meta?.[key]) return
  }
  return previous
}

export function CrewContinuityBadge({node}: {node: GenerationCanvasNode}) {
  const { t } = useTranslation()
  const previous = useGenerationCanvasStore(state => crewPredecessor(node, state.nodes))
  if (node.meta?.crewSuperseded === true) {
    if (node.title === node.meta.crewManagedTitle && node.title.startsWith('已替换 · ')) return null
    return <span className="rounded-oxlyc-sm bg-oxlyc-paper/90 px-2 py-0.5 text-micro text-oxlyc-ink-60">
      {t('generationCommon.node.supersededCrewUnit')}
    </span>
  }
  if (!previous) return null
  const sequence = continuity(previous)!.sequence
  return <button type="button" className="generation-canvas-v2-node__derived-badge"
    title={t('generationCommon.node.locatePreviousCrewUnit', { title: previous.title })}
    onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation()
      const nodes = useGenerationCanvasStore.getState().nodes
      const current = nodes.find(item => item.id === node.id)
      const target = current && crewPredecessor(current, nodes)
      if (target) window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, {detail:{nodeId: target.id}}))
    }}>{t('generationCommon.node.followsCrewUnit', {sequence})}</button>
}
