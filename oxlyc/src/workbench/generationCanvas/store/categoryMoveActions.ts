import { useWorkbenchStore } from '../../workbenchStore'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { captureUndoGuard, getHistoryFlags, pushUndoSnapshot } from '../events/canvasUndoJournal'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { NODE_RENDER_SAFETY } from '../model/generationNodeKinds'
import { groupLayoutLocks } from '../model/groupHierarchy'
import { NODE_VISUAL_TAG_TARGET_CATEGORY, NODE_VISUAL_TAGS } from '../model/nodeClassification'
import { isShotNumberedNode, nextShotIndex } from '../model/shotNumbering'
import { canNodeUseVisualTag, readNodeVisualTag, withNodeVisualTag } from '../nodes/nodeVisualTag'
import { bumpPersistRevision } from './canvasGuards'
import { canvasLayoutSize } from './canvasLayoutMetrics'
import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'
import { finishEditBurst } from './canvasNodeEditActions'

type StoryboardOrigin = Pick<GenerationCanvasNode, 'id' | 'position' | 'shotIndex' | 'groupId'> & { groupIndex?: number }

function storyboardOrigin(node: GenerationCanvasNode) {
  const origin = node.meta?.storyboardOrigin as StoryboardOrigin | undefined
  // Duplicating or pasting copies meta, but must not transfer the original's reserved place.
  if (origin?.id !== node.id || !Number.isFinite(origin.position?.x) || !Number.isFinite(origin.position?.y)) return
  return origin
}

function canRejoin(groupId: string, groups: Map<string, NodeGroup>): boolean {
  const visited = new Set<string>()
  let group = groups.get(groupId)
  while (group && !visited.has(group.id)) {
    if (group.categoryId !== 'shots' || group.layoutLocked || group.collapsed) return false
    if (!group.parentGroupId) return true
    visited.add(group.id)
    group = groups.get(group.parentGroupId)
  }
  return false
}

type Rect = { x: number; y: number; width: number; height: number }
type Interval = [number, number]

// Each overlapping card blocks an open interval for the new card's top-left corner.
// Merge those intervals and take the closest end of the one covering the requested point.
function nearestFree(at: number, blocked: Interval[]): number {
  let low = -Infinity, high = -Infinity
  for (const [start, end] of blocked.sort((a, b) => a[0] - b[0])) {
    if (start >= high) {
      if (high > at) break
      low = start
    }
    high = Math.max(high, end)
  }
  if (at <= low || at >= high) return at
  return at - low < high - at ? low : high
}

// Scan only the original row and column. Re-running the viewport's full candidate
// search for every displaced card would become cubic on dense batch transfers.
function nearbyPosition(rect: Rect, occupied: Rect[]) {
  const row: Interval[] = [], column: Interval[] = []
  for (const b of occupied) {
    const left = b.x - rect.width - NODE_RENDER_SAFETY, right = b.x + b.width + NODE_RENDER_SAFETY
    const top = b.y - rect.height - NODE_RENDER_SAFETY, bottom = b.y + b.height + NODE_RENDER_SAFETY
    if (rect.y > top && rect.y < bottom) row.push([left, right])
    if (rect.x > left && rect.x < right) column.push([top, bottom])
  }
  const x = nearestFree(rect.x, row)
  const y = nearestFree(rect.y, column)
  return Math.abs(x - rect.x) <= Math.abs(y - rect.y) ? { x, y: rect.y } : { x: rect.x, y }
}

/** Reserve free original locations before finding places for displaced cards. */
function placeMoves(nodes: GenerationCanvasNode[], existing: GenerationCanvasNode[]) {
  const box = (node: GenerationCanvasNode) => ({ ...node.position, ...canvasLayoutSize(node) })
  const occupied = existing.map(box)
  const displaced = []
  for (const node of nodes) {
    const rect = box(node)
    if (occupied.some(b => b.x < rect.x + rect.width && b.x + b.width > rect.x &&
        b.y < rect.y + rect.height && b.y + b.height > rect.y)) displaced.push({ node, rect })
    else occupied.push(rect)
  }
  for (const { node, rect } of displaced) {
    node.position = nearbyPosition(rect, occupied)
    occupied.push({ ...rect, ...node.position })
  }
}

export const createCategoryMoveActions: CanvasSliceCreator<Pick<CanvasNodeActions, 'moveNodesToCategory'>> = (set, get) => ({
  moveNodesToCategory: (nodeIds, targetCategoryId) => {
    const current = get()
    const categoryId = targetCategoryId.trim()
    const requested = [...new Set(nodeIds)]
    const lockedIds: string[] = []
    const unchanged = { movedIds: [], skippedIds: requested, lockedIds, canUndo: () => false }
    if (!requested.length || categoryId === 'audio' || !useWorkbenchStore.getState().categories
      .some(category => category.id === categoryId && !category.isHidden)) return unchanged

    const tag = NODE_VISUAL_TAGS.find(tag => NODE_VISUAL_TAG_TARGET_CATEGORY[tag] === categoryId) ?? null
    const byId = new Map(current.nodes.map(node => [node.id, node]))
    const groups = new Map(current.groups.map(group => [group.id, group]))
    const memberships = new Map<string, { groupId: string; groupIndex: number }>()
    for (const group of current.groups) {
      group.nodeIds.forEach((id, groupIndex) => memberships.set(id, { groupId: group.id, groupIndex }))
    }
    const locks = groupLayoutLocks(current)
    const updates = new Map<string, GenerationCanvasNode>()
    const crossing = new Set<string>()
    const returning = new Set<string>()
    const rejoin = new Map<string, { id: string; index: number }[]>()
    const used = new Set(current.nodes.map(node => node.shotIndex))
    const unnumbered: GenerationCanvasNode[] = []

    for (const id of requested) {
      const node = byId.get(id)
      if (!node || !canNodeUseVisualTag(node) || node.meta?.projectReferenceProxy) continue
      const from = node.categoryId || 'shots'
      // A legacy tagged image still in shots can clear its tag without moving.
      if (from === categoryId && (from !== 'shots' || !readNodeVisualTag(node))) continue
      if (node.locked || locks.byNode.has(id)) {
        lockedIds.push(id)
        continue
      }

      const meta = withNodeVisualTag(node.meta, tag)
      meta.canvasVisualTagOverride = true
      const next = { ...node, categoryId, meta }
      updates.set(id, next)
      if (from === categoryId) continue
      crossing.add(id)
      delete next.shotIndex
      delete next.groupId
      if (from === 'shots') {
        meta.storyboardOrigin = {
          id, position: node.position,
          ...(node.shotIndex !== undefined && { shotIndex: node.shotIndex }),
          ...memberships.get(id),
        } satisfies StoryboardOrigin
      }
      if (categoryId !== 'shots') continue
      const origin = storyboardOrigin(node)
      delete meta.storyboardOrigin
      if (origin) {
        returning.add(id)
        next.position = origin.position
      }
      if (origin?.groupId && canRejoin(origin.groupId, groups)) {
        next.groupId = origin.groupId
        const ids = rejoin.get(next.groupId) ?? []
        ids.push({ id, index: origin.groupIndex ?? Infinity })
        rejoin.set(next.groupId, ids)
      }
      const index = origin?.shotIndex
      if (index !== undefined && Number.isSafeInteger(index) && index >= 0 &&
          (!used.has(index) || current.edges.some(edge => edge.source === id && edge.mode === 'first_frame'
            && byId.get(edge.target)?.shotIndex === index))) {
        next.shotIndex = index
        used.add(index)
      } else if (isShotNumberedNode(next)) unnumbered.push(next)
    }
    if (!updates.size) return unchanged

    const movedIds = [...updates.keys()]
    const skippedIds = requested.filter(id => !updates.has(id))
    const arrivals = [...crossing].map(id => updates.get(id)!)
    if (returning.size && returning.size < arrivals.length) {
      // A card from another board shouldn't claim a returning shot's free location.
      arrivals.sort((a, b) => Number(returning.has(b.id)) - Number(returning.has(a.id)))
    }
    let nextNumber = Math.max(nextShotIndex(current.nodes), nextShotIndex(arrivals))
    for (const node of unnumbered) node.shotIndex = nextNumber++
    if (arrivals.length) placeMoves(arrivals, current.nodes.filter(node => (node.categoryId || 'shots') === categoryId))
    const changedGroups = new Map<string, NodeGroup>()
    for (const group of current.groups) {
      if (!rejoin.has(group.id) && !group.nodeIds.some(id => crossing.has(id))) continue
      const nodeIds = group.nodeIds.filter(id => !crossing.has(id))
      for (const { id, index } of (rejoin.get(group.id) ?? []).sort((a, b) => a.index - b.index)) nodeIds.splice(index, 0, id)
      changedGroups.set(group.id, { ...group, nodeIds, updatedAt: Date.now() })
    }

    finishEditBurst()
    pushUndoSnapshot(current, [...movedIds])
    set(state => {
      state.nodes = current.nodes.map(node => updates.get(node.id) ?? node)
      if (changedGroups.size) state.groups = current.groups.map(group => changedGroups.get(group.id) ?? group)
      state.selectedNodeIds = state.selectedNodeIds.filter(id => !crossing.has(id))
      if (crossing.has(state.pendingConnectionSourceId)) {
        state.pendingConnectionSourceId = ''
        state.pendingConnectionSourceSide = 'right'
      }
      // Keep every real edge, including prompt references and materialized group links.
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([
      ...[...updates.values()].map(({ id, position, shotIndex, groupId, meta }) => ({
        type: 'canvas.node.updated',
        payload: { nodeId: id, patch: { categoryId, position, shotIndex: shotIndex ?? null, groupId: groupId ?? null, meta } },
      })),
      ...[...changedGroups.values()].map(group => ({ type: 'canvas.group.updated', payload: { group } })),
    ])
    return { movedIds, skippedIds, lockedIds, canUndo: captureUndoGuard() }
  },
})
