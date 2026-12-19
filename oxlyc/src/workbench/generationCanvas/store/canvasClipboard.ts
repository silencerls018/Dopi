import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { CLIPBOARD_OFFSET, createClipboardNodeId } from './canvasIds'
import i18n from '../../../i18n'
import { independentNodeCopy } from './independentNodeCopy'
import { isShotNumberedNode, nextShotIndex } from '../../../../electron/shared/canvasNodeDefaults'
import { positionInsertionBatch } from './positionInsertionBatch'
import { getInsertionViewport } from './insertionViewport'
import { reconcileAutomaticImageModes } from '../model/automaticImageMode'

export type GenerationCanvasClipboard = {
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  /** A cut moves existing work; only copies detach the task. The next paste becomes a copy again. */
  cut?: boolean
}

export type ClipboardPastePayload = {
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  selectedNodeIds: string[]
}

let clipboard: GenerationCanvasClipboard | null = null

export function setClipboard(payload: GenerationCanvasClipboard | null): void {
  clipboard = payload
}

export function getClipboard(): GenerationCanvasClipboard | null {
  return clipboard
}

export function clearClipboard(): void {
  clipboard = null
}

export function buildSelectedClipboard(
  state: { selectedNodeIds: string[]; nodes: GenerationCanvasNode[]; edges: GenerationCanvasEdge[] },
  nodeIds: readonly string[] = state.selectedNodeIds,
  cut = false,
): GenerationCanvasClipboard | null {
  const selected = new Set(nodeIds)
  if (!selected.size) return null
  const nodes = state.nodes.filter((node) => selected.has(node.id))
  if (!nodes.length) return null
  return {
    nodes,
    ...(cut && { cut }),
    // Copy is content only. Cut keeps the existing inputs on its first move.
    edges: cut ? state.edges.filter(edge => selected.has(edge.target)) : [],
  }
}

export function cloneClipboardPayload(payload: GenerationCanvasClipboard, categoryId?: string): ClipboardPastePayload {
  const idMap = new Map<string, string>()
  const nodes = payload.nodes.map((node) => {
    const id = createClipboardNodeId(node.id)
    idMap.set(node.id, id)
    const copy = payload.cut ? { ...node, id }
      : independentNodeCopy(node, id, categoryId || node.categoryId || 'shots')
    return {
      ...copy,
      title: node.title ? i18n.t('generationCommon.whiteboard.copyName', { name: node.title }) : node.title,
      position: {
        x: node.position.x + CLIPBOARD_OFFSET,
        y: node.position.y + CLIPBOARD_OFFSET,
      },
    }
  })
  const edges = !payload.cut ? [] : payload.edges.flatMap((edge) => {
    const source = idMap.get(edge.source) ?? edge.source
    const target = idMap.get(edge.target)
    if (!source || !target) return []
    return [{
      ...edge,
      id: `edge-${source}-${target}`,
      source,
      target,
    }]
  })
  return {
    nodes,
    edges,
    selectedNodeIds: nodes.map((node) => node.id),
  }
}

/** Allocate shot numbers and place the full selection in the destination category. */
export function prepareNodePaste(payload: GenerationCanvasClipboard, existing: readonly GenerationCanvasNode[],
  categoryId?: string, anchor?: { x: number; y: number }): ClipboardPastePayload {
  const cloned = cloneClipboardPayload(payload, categoryId)
  const { nodes, edges } = cloned
  if (!nodes.length) return cloned
  let nextIndex = nextShotIndex(existing)
  for (const node of nodes) {
    if (isShotNumberedNode(node)) node.shotIndex = nextIndex++
  }
  if (!payload.cut) reconcileAutomaticImageModes(nodes, edges)
  if (anchor) {
    const dx = Math.round(anchor.x - Math.min(...nodes.map(node => node.position.x)))
    const dy = Math.round(anchor.y - Math.min(...nodes.map(node => node.position.y)))
    for (const node of nodes) node.position = { x: node.position.x + dx, y: node.position.y + dy }
    // Preserve exact coordinates for programmatic placement without a mounted canvas.
    if (!categoryId && !nodes.some(node => getInsertionViewport(node.categoryId))) return cloned
  }
  return { ...cloned, nodes: positionInsertionBatch(nodes, existing) }
}

export function __resetCanvasClipboardForTests(): void {
  clearClipboard()
}
