import { rollbackNodeHistory } from '../model/graphOps'
import type { GenerationNodeRunRecord } from '../model/generationCanvasTypes'
import { createRunId } from './canvasIds'
import { bumpPersistRevision } from './canvasGuards'
import { getRunDurationSeconds, mergeRunRecord } from './runRecordHelpers'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import type { CanvasRunActions, CanvasSliceCreator } from './canvasStoreTypes'
import { completeNodeRun, detachBatchResults, updateRunProgress, updateRunStatus } from './nodeRunUpdates'
import { record } from '../../../../electron/catalog/elevenLabsSchema'
import { usesAutomaticImageBatchLayout } from '../model/imageBatchLayout'
import { canvasDraftAnchor, layoutCanvasDrafts } from './layoutCanvasDrafts'
import { doubaoAspectRecovery } from './doubaoAspectRecovery'
import { updateShotBlockingResultMentions, type ShotMentionUpdate } from './shotBlockingResultMentions'

// S5-a3 run 域记账 = 终态收敛:setNodeProgress(每 1.5s 轮询 tick)不入日志(§4.3 瞬态),
// 终态 action 发后态整节点(canvas.node.run-updated)——内部时间戳逻辑再复杂,后态都构造性精确;
// 重放在终态收敛(重放到中途的日志不会出僵尸 running,这正是重启后想要的)。
export const createCanvasRunActions: CanvasSliceCreator<CanvasRunActions> = (set, get) => {
  const emitRunUpdated = (nodeId: string, mentionUpdates: ShotMentionUpdate[] = []) => {
    const node = get().nodes.find((candidate) => candidate.id === nodeId)
    if (node) emitCanvasGesture([{ type: 'canvas.node.run-updated', payload: { node } }, ...mentionUpdates], { source: 'runtime' })
  }
  return {
  setNodeStatus: (nodeId, status, error) => {
    let mentions: ShotMentionUpdate[] = []
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      updateRunStatus(node, status, error)
      if (node.kind === 'video') mentions = updateShotBlockingResultMentions(state.nodes, state.edges, [node])
      bumpPersistRevision(state)
    })
    emitRunUpdated(nodeId, mentions)
  },
  setNodeProgress: (nodeId, progress) => {
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      if (!progress) {
        if (!node.progress) return
        node.progress = undefined
        state.transientProgressRevision += 1
        return
      }
      const needsCheckpoint = updateRunProgress(node, progress)
      state.transientProgressRevision += 1
      if (needsCheckpoint) bumpPersistRevision(state)
    })
  },
  appendNodeRun: (nodeId, run) => {
    const now = Date.now()
    const nextRun: GenerationNodeRunRecord = {
      ...run,
      id: run.id ?? createRunId(nodeId),
      startedAt: run.startedAt ?? now,
      updatedAt: run.updatedAt ?? now,
    }
    const normalizedRun = {
      ...nextRun,
      durationSeconds: getRunDurationSeconds(nextRun),
    }
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.status = normalizedRun.status === 'cancelled' ? 'idle' : normalizedRun.status
      node.error = normalizedRun.status === 'error' ? normalizedRun.error || node.error || 'Generation failed' : undefined
      node.progress = normalizedRun.progress
      node.runs = [normalizedRun, ...(node.runs || []).filter((entry) => entry.id !== normalizedRun.id)]
      bumpPersistRevision(state)
    })
    emitRunUpdated(nodeId)
    return normalizedRun
  },
  trackNodeRun: (nodeId, runId, patch) => {
    let mentions: ShotMentionUpdate[] = []
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      const runIndex = (node.runs || []).findIndex((entry) => entry.id === runId)
      if (runIndex < 0) return
      const nextRuns = [...(node.runs || [])]
      const nextRun = mergeRunRecord(nextRuns[runIndex], patch)
      nextRuns[runIndex] = nextRun
      const isLatestRun = runIndex === 0
      node.status = isLatestRun ? (nextRun.status === 'cancelled' ? 'idle' : nextRun.status) : node.status
      node.error = isLatestRun && nextRun.status === 'error' ? nextRun.error || 'Generation failed' : undefined
      node.progress = isLatestRun ? nextRun.progress : node.progress
      node.runs = nextRuns
      if (isLatestRun && patch.status && node.kind === 'video') mentions = updateShotBlockingResultMentions(state.nodes, state.edges, [node])
      bumpPersistRevision(state)
    })
    emitRunUpdated(nodeId, mentions)
  },
  addNodeResult: (nodeId, result) => {
    let mentions: ShotMentionUpdate[] = []
    let restoringHistory = false
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      restoringHistory = !!result.batchResults?.length && !!doubaoAspectRecovery(node)?.older
      mentions = completeNodeRun(node, result, state.nodes, state.edges)
      bumpPersistRevision(state)
    })
    emitRunUpdated(nodeId, mentions)
    const completedNode = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!restoringHistory && completedNode && usesAutomaticImageBatchLayout(completedNode) && result.type === 'image' && result.batchResults?.length) {
      get().splitNodeImageResults(nodeId, {
        resultIds: detachBatchResults(result).batch.map((entry) => entry.id),
        select: false,
        preserveHistory: true,
        layout: 'auto',
      })
    }
    if (record(result.raw).elevenLabsMode === 'stems') {
      const state = get()
      const parent = state.nodes.find(n => n.id === nodeId)
      if (parent) {
        const names: Record<string, string> = { vocals: '人声', instrumental: '伴奏', drums: '鼓', bass: '贝斯', guitar: '吉他', piano: '钢琴', other: '其他乐器' }
        const delivered = new Set(state.nodes.map(n => n.meta?.stemResultId))
        const drafts = detachBatchResults(result).batch.flatMap((track, index) => {
          if (track.type !== 'audio' || !track.url || delivered.has(track.id)) return []
          delivered.add(track.id)
          const file = track.assetName || `音轨 ${index + 1}`
          const name = Object.entries(names).find(([key]) => file.toLowerCase().replace(/\.[^.]+$/, '').split(/[-_ ]/).includes(key))?.[1] || file
          return [{ kind: 'asset' as const, title: name, categoryId: parent.categoryId, result: track,
            meta: { stemSourceNodeId: nodeId, stemResultId: track.id } }]
        })
        if (!drafts.length) return
        const positions = layoutCanvasDrafts(drafts, state.nodes, { anchor: canvasDraftAnchor(parent), groups: state.groups })
        drafts.forEach(({ result: track, ...input }, index) => {
          const child = state.addNode({ ...input, position: positions[index], exactPosition: true, select: false })
          state.updateNode(child.id, { result: track, status: 'success' })
        })
      }
    }
  },
  rollbackHistory: (nodeId, resultId) => {
    const before = get().nodes
    let mentions: ShotMentionUpdate[] = []
    set((state) => {
      const nextNodes = rollbackNodeHistory(state.nodes, nodeId, resultId)
      if (nextNodes === state.nodes) return
      state.nodes = nextNodes
      const restored = nextNodes.find(node => node.id === nodeId)
      if (restored) mentions = updateShotBlockingResultMentions(state.nodes, state.edges, [restored])
      bumpPersistRevision(state)
    })
    if (get().nodes !== before) emitRunUpdated(nodeId, mentions)
  },
  }
}
