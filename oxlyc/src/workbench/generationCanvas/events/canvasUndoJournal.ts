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
type ProjectChange = { before: CanvasProjection; navigate: (undo: boolean) => void }
type HistoryBarrier = { position: number; cursor: JournalCursor; categoryMoveIds?: readonly string[]; navigate?: ProjectChange['navigate'] }

const HISTORY_LIMIT = 80

// Monotonic within a session, independent of cursor movement and prefix compaction.
// Proposal abort captures this before pushing its barrier, so array offsets are unsafe.
let position = 0
let cursor: JournalCursor = { position, projection: emptyCanvasProjection() }
let undoBarriers: HistoryBarrier[] = []
let redoBarriers: HistoryBarrier[] = []
const transferredNodes = new Set<string>()
const transferredGroups = new Set<string>()

// Deleting a physical file cannot be reversed by canvas Undo. Keep other edits undoable and
// scrub only snapshots that predate deletion, leaving later imports at the same path untouched.
type Scrub = (snapshot: CanvasProjection) => CanvasProjection
const removedMedia = new WeakMap<JournalCursor, Set<Scrub>>()
export function checkpointRemovedMedia(current: CanvasProjection, scrub: Scrub) {
  for (const barrier of [...undoBarriers, ...redoBarriers]) {
    const actions = removedMedia.get(barrier.cursor) ?? new Set<Scrub>()
    actions.add(scrub)
    removedMedia.set(barrier.cursor, actions)
  }
  cursor = { position: ++position, projection: current }
}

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
  for (const scrub of removedMedia.get(target) ?? []) projection = scrub(projection)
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

export function isCurrentProjectChange(navigate: ProjectChange['navigate']) {
  return undoBarriers.at(-1)?.navigate === navigate
}

/** S6-2: proposal actions share the one barrier created outside their gesture context. */
export function pushUndoSnapshot(_state?: unknown, categoryMoveIds?: readonly string[], change?: ProjectChange): void {
  if (getActiveCanvasGestureContext()?.suppressUndoBarriers) return
  // The library can place assets between user gestures, outside the canvas event stream.
  if (change) cursor = { position, projection: change.before }
  undoBarriers.push({ position, cursor, categoryMoveIds, navigate: change?.navigate })
  redoBarriers = []
  if (undoBarriers.length > HISTORY_LIMIT) {
    undoBarriers = undoBarriers.slice(-HISTORY_LIMIT)
    compactHistory()
  }
}

function restoreFields<T extends object>(live: T, saved: T, keys: (keyof T)[]): T {
  const result = { ...live }
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(saved, key)) result[key] = saved[key]
    else delete result[key]
  }
  return result
}

function navigateTo(barrier: HistoryBarrier, live?: CanvasProjection): CanvasProjection {
  cursor = barrier.cursor
  const saved = replayTo(cursor)
  if (removedMedia.has(cursor)) cursor = { position, projection: saved }
  if (!barrier.categoryMoveIds || !live) return saved

  // Job completion is not a new undo barrier. Restore only the placement that this
  // gesture owns, keeping live results, progress, prompts and bindings on every card.
  const ids = new Set(barrier.categoryMoveIds)
  const placements = new Map(saved.nodes.filter(node => ids.has(node.id)).map(node => [node.id, node]))
  const nodes = live.nodes.map(node => {
    const target = placements.get(node.id)
    if (!target) return node
    const next = restoreFields(node, target, ['categoryId', 'position', 'groupId', 'shotIndex'])
    const meta = restoreFields(node.meta ?? {}, target.meta ?? {},
      ['visualTag', 'visualTagSource', 'canvasVisualTagOverride', 'storyboardOrigin'])
    if (target.meta || Object.keys(meta).length) next.meta = meta
    else delete next.meta
    return next
  })
  const projection = { ...saved, nodes, edges: live.edges }
  // A subsequent edit must replay from the corrected state. Share untouched records
  // and replace the cursor instead of appending a full snapshot on every navigation.
  cursor = { position, projection }
  return projection
}

export function popUndo(live?: CanvasProjection): CanvasProjection | undefined {
  const barrier = undoBarriers.pop()
  if (!barrier) return undefined
  redoBarriers = [...redoBarriers, { ...barrier, position, cursor }].slice(-HISTORY_LIMIT)
  barrier.navigate?.(true)
  return navigateTo(barrier, live)
}

export function popRedo(live?: CanvasProjection): CanvasProjection | undefined {
  const barrier = redoBarriers.pop()
  if (!barrier) return undefined
  undoBarriers = [...undoBarriers, { ...barrier, position, cursor }].slice(-HISTORY_LIMIT)
  barrier.navigate?.(false)
  return navigateTo(barrier, live)
}

/** Transaction anchor: never rewinds when undo/redo changes the active cursor. */
export function getUndoJournalPosition(): number {
  return position
}

/** A delayed undo affordance must never pop another edit, even after switching canvases
 * (the counter resets) or capturing an empty drag barrier (the counter stays put). */
export function captureUndoGuard(): () => boolean {
  const top = undoBarriers.at(-1)
  const at = position
  if (!top || getActiveCanvasGestureContext()?.suppressUndoBarriers) return () => false
  return () => position === at && undoBarriers.at(-1) === top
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
