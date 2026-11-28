// 会话撤销日志保存事件分支；undo/redo 只移动游标，磁盘审计仍记录完整导航后态。
// barrier 持有游标而非复制画布。放弃的 redo 分支随引用释放，最老步骤淘汰时压缩共同前缀。
import { applyCanvasEvent, emptyCanvasProjection, type CanvasProjection } from './canvasEventReducer'
import { getActiveCanvasGestureContext } from './canvasGestureContext'
import { excludeTransferredNodes } from '../model/graphOps'

type JournalEvent = { type: string; payload: Record<string, unknown> }
type JournalCursor = {
  position: number
  parent?: JournalCursor
  event?: JournalEvent
  projection?: CanvasProjection
}
type HistoryBarrier = { position: number; cursor: JournalCursor }

const HISTORY_LIMIT = 80

// Monotonic within a session, independent of cursor movement and prefix compaction.
// Proposal abort captures this before pushing its barrier, so array offsets are unsafe.
let position = 0
let cursor: JournalCursor = { position, projection: emptyCanvasProjection() }
let undoBarriers: HistoryBarrier[] = []
let redoBarriers: HistoryBarrier[] = []
const transferredNodes = new Set<string>()
const transferredGroups = new Set<string>()

function replayTo(target: JournalCursor): CanvasProjection {
  const events: JournalEvent[] = []
  let current = target
  while (current.parent && current.event) {
    events.push(current.event)
    current = current.parent
  }
  let projection = current.projection!
  for (let index = events.length - 1; index >= 0; index -= 1) {
    projection = applyCanvasEvent(projection, events[index])
  }
  return transferredNodes.size ? excludeTransferredNodes(projection, transferredNodes, transferredGroups) : projection
}

export function checkpointSceneTransfer(projection: CanvasProjection, nodes: ReadonlySet<string>, groups: ReadonlySet<string>): void {
  for (const id of nodes) transferredNodes.add(id)
  for (const id of groups) transferredGroups.add(id)
  cursor = { position: ++position, projection }
  redoBarriers = []
}

/** Undo on the destination may undo its own edits, but must keep a transfer from another scene. */
export function checkpointIncomingSceneTransfer(before: CanvasProjection, after: CanvasProjection): void {
  const added = <T extends { id: string }>(previous: T[], next: T[]) => {
    const ids = new Set(previous.map(item => item.id))
    return next.filter(item => !ids.has(item.id))
  }
  const nodes = added(before.nodes, after.nodes)
  const edges = added(before.edges, after.edges)
  const groups = added(before.groups, after.groups)
  const include = <T extends { id: string }>(history: T[], incoming: T[]) => {
    const ids = new Set(incoming.map(item => item.id))
    return [...history.filter(item => !ids.has(item.id)), ...incoming]
  }
  undoBarriers = undoBarriers.map(barrier => {
    const previous = replayTo(barrier.cursor)
    return { ...barrier, cursor: { position: barrier.position, projection: {
      ...previous, nodes: include(previous.nodes, nodes), edges: include(previous.edges, edges), groups: include(previous.groups, groups),
    } } }
  })
  for (const node of nodes) transferredNodes.delete(node.id)
  for (const group of groups) transferredGroups.delete(group.id)
  cursor = { position: ++position, projection: after }
  redoBarriers = []
}

/** Keep every reachable branch, replacing only prefixes older than all live cursors. */
function compactHistory(): void {
  const roots = [cursor, ...undoBarriers.map((barrier) => barrier.cursor), ...redoBarriers.map((barrier) => barrier.cursor)]
  const oldest = Math.min(...roots.map((root) => root.position))
  const checkpoints = new Set<JournalCursor>()
  for (const root of roots) {
    let current = root
    while (current.parent && current.position > oldest) current = current.parent
    if (current.parent) checkpoints.add(current)
  }
  for (const checkpoint of checkpoints) {
    checkpoint.projection = replayTo(checkpoint)
    delete checkpoint.parent
    delete checkpoint.event
  }
}

/** Navigation snapshots still reach the audit sink, but must not duplicate the undo graph. */
export function appendToUndoJournal(events: readonly JournalEvent[], historyNavigation = false): void {
  for (const event of events) {
    position += 1
    if (!historyNavigation) cursor = { position, parent: cursor, event }
  }
}

export function getHistoryFlags(): { canUndo: boolean; canRedo: boolean } {
  return { canUndo: undoBarriers.length > 0, canRedo: redoBarriers.length > 0 }
}

/** S6-2: proposal actions share the one barrier created outside their gesture context. */
export function pushUndoSnapshot(_state?: unknown): void {
  if (getActiveCanvasGestureContext()?.suppressUndoBarriers) return
  undoBarriers.push({ position, cursor })
  redoBarriers = []
  if (undoBarriers.length > HISTORY_LIMIT) {
    undoBarriers = undoBarriers.slice(-HISTORY_LIMIT)
    compactHistory()
  }
}

export function popUndo(): CanvasProjection | undefined {
  const barrier = undoBarriers.pop()
  if (!barrier) return undefined
  redoBarriers = [...redoBarriers, { position, cursor }].slice(-HISTORY_LIMIT)
  cursor = barrier.cursor
  return replayTo(cursor)
}

export function popRedo(): CanvasProjection | undefined {
  const barrier = redoBarriers.pop()
  if (!barrier) return undefined
  undoBarriers = [...undoBarriers, { position, cursor }].slice(-HISTORY_LIMIT)
  cursor = barrier.cursor
  return replayTo(cursor)
}

/** Transaction anchor: never rewinds when undo/redo changes the active cursor. */
export function getUndoJournalPosition(): number {
  return position
}

/** Remove transaction barriers, preserving earlier history and the actual compensated state. */
export function dropUndoBarriersAfter(start: number): void {
  undoBarriers = undoBarriers.filter((barrier) => barrier.position < start)
  redoBarriers = redoBarriers.filter((barrier) => barrier.position < start)
  // Failed proposals can repeat without ever reaching the 80-step eviction path.
  // Fold their completed compensation into a checkpoint rather than retaining all
  // temporary nodes and inverse events. Do not restore the pre-transaction graph:
  // runtime/user changes may have arrived while the asynchronous proposal ran.
  // Earlier undo/redo cursors remain independent; the durable audit is untouched.
  cursor = { position, projection: replayTo(cursor) }
}

/** 切项目/hydrate:历史清零，跨会话审计仍由磁盘日志负责。 */
export function clearHistory(): void {
  seedUndoJournalBase(emptyCanvasProjection())
}

export function seedUndoJournalBase(projection: CanvasProjection): void {
  transferredNodes.clear()
  transferredGroups.clear()
  position = 0
  cursor = { position, projection: { nodes: projection.nodes, edges: projection.edges, groups: projection.groups } }
  undoBarriers = []
  redoBarriers = []
}

/** Counts actual retained records, rather than the monotonic transaction position. */
export function __getCanvasUndoJournalStatsForTests(): { events: number; checkpoints: number; undo: number; redo: number } {
  const seen = new Set<JournalCursor>()
  let events = 0
  let checkpoints = 0
  for (const root of [cursor, ...undoBarriers.map((barrier) => barrier.cursor), ...redoBarriers.map((barrier) => barrier.cursor)]) {
    let current: JournalCursor | undefined = root
    while (current && !seen.has(current)) {
      seen.add(current)
      if (current.event) events += 1
      else checkpoints += 1
      current = current.parent
    }
  }
  return { events, checkpoints, undo: undoBarriers.length, redo: redoBarriers.length }
}

export function __resetCanvasUndoJournalForTests(): void {
  clearHistory()
}
