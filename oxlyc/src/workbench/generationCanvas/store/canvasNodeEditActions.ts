import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { getHistoryFlags, pushUndoSnapshot } from '../events/canvasUndoJournal'
import { automaticImageModeChangeEvents, reconcileAutomaticImageModes } from '../model/automaticImageMode'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { withCategoryDefaultVisualTag } from '../model/nodeClassification'
import { bumpPersistRevision, shouldPersistCanvasMutation } from './canvasGuards'
import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'
import { changedShotPromptReferences, updateShotBlockingAssetEdges } from './shotBlockingEdgeUpdates'
import { updateShotBlockingResultMentions, type ShotMentionUpdate } from './shotBlockingResultMentions'
import { applyVideoDurationFromTitle } from '../nodes/videoDurationFromTitle'
import { isBoundShotBlockingImage, shotDrawingTitle } from '../../../../electron/shared/shotBlockingLinks'

// 编辑突发(burst)粒度的撤销点:提示词/参数是逐键连续写入,原先完全不打 barrier →
// Cmd+Z 一撤直接跳回上一个结构操作,把整段输入连带丢掉(「回退不到我之前的地方」,
// 2026-06-12 用户复现)。同一节点的连续编辑算一步;换节点或停顿 >3s 开新一步。
const EDIT_BURST_WINDOW_MS = 3000
let lastEditBurst = { nodeId: '', at: 0 }

/** The next edit on the same node starts a separate undo step after a structural change. */
export function finishEditBurst() {
  lastEditBurst = { nodeId: '', at: 0 }
}

function pushEditBurstBarrier(nodeId: string, state: unknown): void {
  const now = Date.now()
  if (lastEditBurst.nodeId !== nodeId || now - lastEditBurst.at > EDIT_BURST_WINDOW_MS) {
    pushUndoSnapshot(state)
  }
  lastEditBurst = { nodeId, at: now }
}

export const createNodeEditActions: CanvasSliceCreator<Pick<CanvasNodeActions, 'updateNode' | 'updateNodePrompt'>> = (set, get) => ({
  updateNode: (nodeId, patch, options) => {
    const pre = get()
    let promptEdges:ReturnType<typeof updateShotBlockingAssetEdges>=[]
    let mentions: ShotMentionUpdate[] = []
    const existing = pre.nodes.find((candidate) => candidate.id === nodeId)
    if (!existing) return
    if (typeof patch.title === 'string' && Object.keys(patch).length === 1) {
      const title = patch.title
      if (title === existing.title) return
      // Category mirrors are views of one node. Independent nodes may share a file.
      const sourceId = existing.meta?.classificationMirrorOf || existing.id
      const updates = new Map<string, Partial<GenerationCanvasNode>>()
      const owner = existing.kind === 'video' ? pre.nodes.find(node => node.id === sourceId) : undefined
      for (const node of pre.nodes) {
        // Keep default drawing names in the same undo step. Legacy generic titles resolve at display time.
        if (owner && node.meta?.blockingForVideoNodeId === owner.id && isBoundShotBlockingImage(node) &&
          !node.meta.canvasTitleOverride && !node.locked && node.title === shotDrawingTitle(owner)) {
          const renamed = shotDrawingTitle({ ...owner, title })
          if (renamed !== node.title) updates.set(node.id, { title: renamed })
        }
        if ((node.meta?.classificationMirrorOf || node.id) !== sourceId || node.result?.url !== existing.result?.url) continue
        const meta = node.meta ?? {}
        const withDuration = node.locked || ['running', 'queued', 'recoverable'].includes(node.status ?? '')
          ? meta : applyVideoDurationFromTitle({ ...node, title }, meta)
        updates.set(node.id, { title, ...(options?.canvasTitleEdit
          ? { meta: { ...withDuration, canvasTitleOverride: true } }
          : withDuration !== meta && { meta: withDuration }) })
      }
      if (options?.undo !== false) {
        pushUndoSnapshot(pre)
        finishEditBurst()
      }
      set(state => {
        for (const node of state.nodes) {
          const update = updates.get(node.id)
          if (update) Object.assign(node, update)
        }
        if (shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
        if (options?.undo !== false) Object.assign(state, getHistoryFlags())
      })
      emitCanvasGesture(Array.from(updates, ([id, update]) => ({
        type: 'canvas.node.updated', payload: { nodeId: id, patch: update },
      })))
      return
    }

    const normalizedPatch = patch.result?.type === 'image'
      ? { ...patch, meta: withCategoryDefaultVisualTag(patch.meta ?? existing.meta, existing.categoryId) }
      : patch
    const promptReferencesChanged = changedShotPromptReferences(existing, normalizedPatch)
    const refreshModes = normalizedPatch.meta || 'references' in normalizedPatch || promptReferencesChanged
    if (options?.undo !== false && ('prompt' in normalizedPatch || 'meta' in normalizedPatch || 'title' in normalizedPatch || 'references' in normalizedPatch)) {
      pushEditBurstBarrier(nodeId, pre)
    }
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      Object.assign(node, normalizedPatch)
      if (promptReferencesChanged) promptEdges=updateShotBlockingAssetEdges(state.nodes,state.edges,new Set([nodeId]))
      if (refreshModes) reconcileAutomaticImageModes(state.nodes, state.edges)
      if ('result' in normalizedPatch || (node.kind === 'video' && ('locked' in normalizedPatch || 'status' in normalizedPatch)))
        mentions = updateShotBlockingResultMentions(state.nodes, state.edges, [node])
      if (shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
    })
    const nodes = get().nodes
    const committedPatch = normalizedPatch.meta
      ? { ...normalizedPatch, meta: nodes.find(node => node.id === nodeId)!.meta }
      : normalizedPatch
    emitCanvasGesture([
      { type: 'canvas.node.updated', payload: { nodeId, patch: committedPatch } },
      ...promptEdges,
      ...(refreshModes ? automaticImageModeChangeEvents(pre.nodes, nodes) : []),
      ...mentions,
    ])
  },
  updateNodePrompt: (nodeId, prompt) => {
    const before = get()
    const existing = before.nodes.find(candidate => candidate.id === nodeId)
    if (!existing) return
    const refreshModes = changedShotPromptReferences(existing, { prompt })
    pushEditBurstBarrier(nodeId, before)
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.prompt = prompt
      if (refreshModes) reconcileAutomaticImageModes(state.nodes, state.edges)
      bumpPersistRevision(state)
    })
    emitCanvasGesture([
      { type: 'canvas.node.prompt-changed', payload: { nodeId, prompt } },
      ...(refreshModes ? automaticImageModeChangeEvents(before.nodes, get().nodes) : []),
    ])
  },
})
