import { canvasNodeText } from '../../../../electron/capabilityCore/canvasNodeText'
import {
  creationCanvasLimits as limits, type CreationCanvasProposal, type CreationCanvasQuery, type CreationCanvasSnapshot,
} from '../../../../electron/shared/creationAgent'
import { parsePromptSegments } from '../../assets/promptMentions'
import { getActiveCanvasGestureContext, withCanvasGestureContext } from '../../generationCanvas/events/canvasGestureContext'
import { captureUndoGuard, getUndoJournalPosition } from '../../generationCanvas/events/canvasUndoJournal'
import { normalizeStoreSnapshot } from '../../generationCanvas/store/canvasSnapshotNormalizer'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'
import { useGenerationCanvasStore } from '../../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { revealScriptNode } from '../createNodeFromSelection'
import { isCreationProjectReady } from '../creationBackgroundTurn'
import { canvasText as t } from './canvasLanguage'
import { localCanvasCommand } from './canvasLocal'
import { planCanvasActions } from './canvasPlan'

export type CanvasPreview = {
  rows: { title: string; detail: string }[]
  apply: () => { undo?: () => void; reveal?: () => void }
}

function expired(): never {
  throw new Error(t('画布或操作已变更，请重新发起请求。', 'The canvas or action has changed. Please ask again.'))
}

/** Compare immutable graph identities without retaining old graphs in a chat thread. */
function graphVersion(state: GenerationCanvasState) {
  const revision = state.persistRevision
  const progress = state.transientProgressRevision
  const nodeCount = state.nodes.length
  const position = getUndoJournalPosition()
  const records = new WeakSet([state.nodes, state.edges, state.groups, state.generationDefaults])
  const running = new Set(state.nodes.filter(node => node.status === 'running').map(node => node.id))
  const unchanged = running.size ? new WeakSet(state.nodes) : undefined
  return (next: GenerationCanvasState) => {
    if (revision !== next.persistRevision || next.nodes.length !== nodeCount || !records.has(next.edges) ||
        !records.has(next.groups) || !records.has(next.generationDefaults)) return false
    if (records.has(next.nodes)) return true
    // A generation percentage tick must not invalidate every preview. Only untouched running
    // cards may have been replaced, and there must be no edit (including an unsaved text edit).
    return !!unchanged && progress !== next.transientProgressRevision && position === getUndoJournalPosition() &&
      next.nodes.every(node => unchanged.has(node) || (node.status === 'running' && running.has(node.id)))
  }
}

type CurrentCanvas = { canvasId: string; canvasName: string; canvas: GenerationCanvasState }
type Plan = ReturnType<typeof planCanvasActions>

/** Prompt chips store encoded URLs. Only their visible names belong in the model context. */
function readablePrompt(text: string) {
  const value = !text.includes('@[asset:') ? text : parsePromptSegments(text, true)
    .map(segment => segment.type === 'text' ? segment.value : '@' + (segment.cardName || t('素材', 'media'))).join('')
  // One extra character lets the main process mark a truncated excerpt accurately.
  return value.slice(0, limits.prompt + 1)
}

function readCanvas({ canvas, canvasId, canvasName }: CurrentCanvas, query: CreationCanvasQuery): CreationCanvasSnapshot {
  if (!query || !['summary', 'nodes'].includes(query.kind) ||
      (query.search !== undefined && (typeof query.search !== 'string' || !query.search.trim() || query.search.length > limits.title)) ||
      (query.nodeIds !== undefined && (!Array.isArray(query.nodeIds) || !query.nodeIds.length || query.nodeIds.length > 12 ||
        query.nodeIds.some(id => typeof id !== 'string' || !id.trim() || id.length > limits.id)))) {
    throw new Error(t('无法识别画布查询。', 'Invalid canvas query.'))
  }
  const detailed = query.kind === 'nodes'
  const search = query.search?.trim().toLowerCase()
  const selectedNodeIds = canvas.selectedNodeIds.slice(0, 100)
  const selected = new Set(selectedNodeIds)
  const ids = query.nodeIds?.length ? new Set(query.nodeIds) : undefined
  const matches = canvas.nodes.filter(node => {
    if (ids && !ids.has(node.id)) return false
    if (search && !node.title.toLowerCase().includes(search) && node.id.toLowerCase() !== search &&
        (!node.shotIndex || search !== String(node.shotIndex))) return false
    return !detailed || !!search || !!ids || selected.has(node.id)
  })
  const nodes = [...matches.filter(node => selected.has(node.id)), ...matches.filter(node => !selected.has(node.id))]
    .slice(0, detailed ? 12 : 100)
    .map(node => ({
      id: node.id, kind: node.kind, title: node.title.slice(0, limits.title), locked: !!node.locked, status: node.status,
      ...(node.shotIndex && { shotIndex: node.shotIndex }),
      ...(detailed ? { prompt: readablePrompt(canvasNodeText(node)) } : {}),
    }))
  const returned = new Set(nodes.map(node => node.id))
  const edges = canvas.edges.filter(edge => returned.has(edge.source) && returned.has(edge.target))
    .slice(0, 200).map(({ source, target }) => ({ source, target }))
  return { canvasId, canvasName, nodeCount: canvas.nodes.length, edgeCount: canvas.edges.length, selectedNodeIds, nodes, edges }
}

function applyGraph(canvas: GenerationCanvasState, plan: Plan) {
  if (getActiveCanvasGestureContext() || canvas.pendingConnectionSourceId) expired()
  const updates = new Map(plan.replacements.map(node => [node.id, node]))
  const nodes = [...canvas.nodes.map(node => updates.get(node.id) ?? node), ...plan.drafts]
  const edges = [...canvas.edges, ...plan.links]
  const snapshot = { nodes, edges, groups: canvas.groups }

  // The shared live bridge normalizes legacy references. Decline changes that would imply
  // unpreviewed prompt edits, edge materialization or deletion of existing project data.
  const normalized = normalizeStoreSnapshot(snapshot, { preserveInFlight: true })
  if (normalized.nodes.length !== nodes.length || normalized.edges.length !== edges.length ||
      normalized.groups.length !== canvas.groups.length ||
      normalized.nodes.some((node, i) => node.id !== nodes[i].id || (node.prompt ?? '') !== (nodes[i].prompt ?? '')) ||
      normalized.edges.some((edge, i) => edge.id !== edges[i].id)) {
    throw new Error(t('涉及自动关联的素材，请在画布内完成此操作。', 'Edit linked media directly on the canvas.'))
  }
  const proposalId = 'creation_' + crypto.randomUUID()
  withCanvasGestureContext({ source: 'agent', txnId: 'txn_' + proposalId, proposalId }, () => {
    canvas.applyExternalGraph(snapshot)
  })
}

/** One session per conversation turn. Bind identity eagerly, access content only on demand. */
export function createCanvasSession(projectId: string) {
  const project = useProjectCanvasStore.getState()
  // The store has a placeholder active ID even before the first project is hydrated.
  const canvasId = project.projectId === projectId &&
    project.canvases.some(entry => entry.id === project.activeCanvasId) ? project.activeCanvasId : ''
  const visible = new Set<string>()
  let readVersion: ReturnType<typeof graphVersion> | undefined

  function current(): CurrentCanvas {
    const project = useProjectCanvasStore.getState()
    const entry = project.canvases.find(item => item.id === canvasId)
    const canvas = useGenerationCanvasStore.getState()
    if (!projectId || !isCreationProjectReady(projectId) || project.projectId !== projectId ||
        !entry || project.activeCanvasId !== canvasId || !canvas.isReady) {
      throw new Error(t('请等当前画布加载完成后重试。', 'Wait for the current canvas to finish loading and retry.'))
    }
    return { canvasId, canvasName: entry.name, canvas }
  }

  function read(query: CreationCanvasQuery) {
    const live = current()
    if (readVersion && !readVersion(live.canvas)) expired()
    const result = readCanvas(live, query)
    readVersion ??= graphVersion(live.canvas)
    for (const node of result.nodes ?? []) visible.add(node.id)
    return result
  }

  function prepare(proposal: CreationCanvasProposal, allowed: ReadonlySet<string>): CanvasPreview {
    const { canvas } = current()
    if (!proposal || proposal.canvasId !== canvasId || (readVersion && !readVersion(canvas))) expired()
    const plan = planCanvasActions(canvas, proposal.actions, allowed)
    const valid = graphVersion(canvas)
    let applied = false
    return {
      rows: plan.rows,
      apply() {
        const live = current().canvas
        if (applied || !valid(live)) expired()
        applied = true
        const changes = plan.drafts.length + plan.replacements.length + plan.links.length
        if (changes) applyGraph(live, plan)
        const isLastAction = captureUndoGuard()
        const committed = graphVersion(current().canvas)
        if (plan.focus) revealScriptNode(projectId, canvasId, plan.focus)
        if (!changes) return {}
        const target = plan.focus || plan.drafts[0]?.id || plan.links[0]?.target || plan.replacements[0].id
        return {
          reveal() {
            if (!current().canvas.nodes.some(node => node.id === target)) expired()
            revealScriptNode(projectId, canvasId, target)
          },
          undo() {
            const state = current().canvas
            if (!state.canUndo || !committed(state) || !isLastAction()) expired()
            state.undo()
          },
        }
      },
    }
  }

  function local(message: string) {
    // A local selection command already names its target. It grants no model access to that node.
    return localCanvasCommand(message, current, proposal => prepare(proposal, new Set(current().canvas.selectedNodeIds)))
  }
  return { canvasId, read, preview: (proposal: CreationCanvasProposal) => prepare(proposal, visible), local }
}
