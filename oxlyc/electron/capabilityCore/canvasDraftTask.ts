import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { existingCanvasTargets, type CanvasRequestIntent } from '../shared/canvasRequestIntent'
import type { CanvasDramaPublication } from './canvasDramaPublication'

type Row = Record<string, unknown>
type ReviewState = {
  intent?: CanvasRequestIntent
  confirmation?: { plan: CanvasRequestIntent; original: boolean }
  publication: CanvasDramaPublication
}
const list = (value: unknown): Row[] => Array.isArray(value) ? value : []
const ids = (value: unknown): string[] => Array.isArray(value)
  ? value.filter((id): id is string => typeof id === 'string' && !!id) : []

// Moving existing shots or synchronizing a blocking diagram has extra effects.
// Neither can inherit a plain "write drafts" review.
function createsDrafts(method: string, params: Row) {
  if (method === 'canvas.addNodes') return true
  if (method !== 'canvas.scene') return false
  const request = params.request as Row | undefined
  const drafts = list(request?.drafts)
  return request?.action === 'place' && !ids(request.nodeIds).length && drafts.length > 0 &&
    drafts.every(draft => draft && !draft.blocking && !draft.blockingForVideoNodeId && !draft.shotBlockingCue)
}

// Only a reference's destination gains an input. Disconnecting existing wires,
// replacing groups or duplicating existing nodes still needs the full graph check.
function draftTargets(method: string, params: Row): string[] {
  if (method === 'canvas.connect') return list(params.connections).map(link => String(link?.target ?? ''))
  if (method === 'canvas.setPrompt') return existingCanvasTargets(method, params)
  if (method !== 'canvas.edit' || !list(params.operations).every(op =>
    op?.type === 'update' || op?.type === 'layout' || op?.type === 'group' && !op.groupId)) return []
  return existingCanvasTargets(method, params)
}

/** One live user instruction. Retain only the ability to add drafts and the
 * destinations actually created by the host, never a union of past permissions. */
export class CanvasDraftTask {
  private creation?: CanvasRequestIntent
  private readonly created = new Map<string, string>()

  record(method: string, params: Row, result: unknown) {
    if (!result || typeof result !== 'object' || params.dryRun) return false
    const receipt = result as Row
    if (receipt.cancelled || receipt.error || receipt.performed === false ||
        receipt.status !== undefined && receipt.status !== 'applied' ||
        receipt.verification !== undefined && receipt.verification !== 'matched') return false
    const previousCount = this.created.size
    if (method === 'canvas.addNodes' && typeof params.expectedCanvasId === 'string') {
      for (const id of ids(receipt.ids)) this.created.set(id, params.expectedCanvasId)
    }
    if (method === 'canvas.scene' && receipt.changed === true && typeof receipt.canvasId === 'string') {
      const placed = new Set(ids(receipt.placed))
      for (const id of ids(receipt.createdNodeIds)) if (placed.has(id)) this.created.set(id, receipt.canvasId)
    }
    return this.created.size > previousCount
  }

  review(plan: CanvasRequestIntent, { intent, confirmation, publication }: ReviewState, request: string) {
    const previous = confirmation?.plan ?? intent
    const resuming = !confirmation && this.creation?.userQuote === plan.userQuote &&
      !plan.nodeIds && plan.effects.every(effect => effect === 'create' || effect === 'navigate')
    if (previous && !resuming && (confirmation || previous.userQuote === plan.userQuote)) {
      plan.nodeIds ??= previous.nodeIds
      publication.preserveDraftReview(previous, request, plan)
      const routine = plan.effects.every(effect => ['edit', 'layout', 'connect', 'navigate'].includes(effect))
      if (!confirmation && routine && this.created.size) {
        // A recheck of a creation-only plan must never grant whole-project editing.
        if (!plan.nodeIds && previous.effects.includes('create') && !previous.effects.includes('edit'))
          plan.nodeIds = [...this.created.keys()]
        if (plan.nodeIds?.every(id => this.created.has(id))) return plan
      }
      const allowed = previous.nodeIds && new Set(previous.nodeIds)
      if (allowed && plan.nodeIds?.some(id => !allowed.has(id))) {
        const message = confirmation ? '用户已确认原节点范围。请按回执中的节点 ID 继续。'
          : '本次核对超出了已指定的节点范围。请按回执中的节点 ID 继续。'
        throw new CanvasOperationRejected(message, 'target_out_of_scope', previous)
      }
      if (!confirmation && allowed && routine && previous.effects.includes('edit')) {
        // Keep the edit target when the model rechecks an intermediate layout or link.
        return { ...plan, effects: [...new Set([...plan.effects, 'edit' as const])] }
      }
      if (plan.effects.some(effect => effect !== 'navigate' && !previous.effects.includes(effect))) {
        const message = confirmation?.original ? '用户选择了继续原任务。请按回执中的已确认动作执行。'
          : '新操作超出了已核对的范围。请按原任务继续，不要重复询问。'
        throw new CanvasOperationRejected(message, 'action_not_requested', previous)
      }
    }
    if (!confirmation && !plan.nodeIds && plan.effects.includes('create')) this.creation ??= plan
    return confirmation?.plan ?? plan
  }

  // A prompt ID from a successful placement already has an exact destination.
  // Never redirect an explicit canvas or a node outside this instruction.
  bindPrompt(params: Row) {
    if (params.targetCanvasId !== undefined || typeof params.nodeId !== 'string') return
    const canvas = this.created.get(params.nodeId)
    if (canvas && canvas !== params.expectedCanvasId) params.targetCanvasId = canvas
  }

  onlyNew(method: string, params: Row) {
    if (createsDrafts(method, params)) return true
    const targets = draftTargets(method, params)
    const canvas = params.targetCanvasId ?? params.expectedCanvasId
    return !!canvas && targets.length > 0 && targets.every(id => this.created.get(id) === canvas)
  }

  continues(current: CanvasRequestIntent, method: string, params: Row) {
    if (createsDrafts(method, params)) return !!this.creation
    if (this.onlyNew(method, params)) return true
    // Editing a named target includes attaching inputs and positioning that
    // target. An instruction to move nodes alone never enables content edits.
    if (!current.nodeIds || !current.effects.includes('edit')) return false
    if (method !== 'canvas.connect' && !(method === 'canvas.edit' && list(params.operations).every(op =>
      op?.type === 'layout' || op?.type === 'update' &&
      Object.keys(op).every(key => ['nodeId', 'type', 'position', 'size'].includes(key))))) return false
    const targets = draftTargets(method, params)
    const allowed = new Set(current.nodeIds)
    return targets.length > 0 && targets.every(id => allowed.has(id))
  }
}
