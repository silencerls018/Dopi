// ComfyUI ws 进度事件 → 画布节点（P 轨渲染层桥，镜像 reviewEventBridge 的 init-once 形态）。
// 主进程 comfyuiProgressSocket 推 {kind: progress|preview|queue|done}；这里翻成
// setNodeProgress（文案必经 narrate 注册表，S2 纪律）+ 预览帧写会话级瞬态 store（绝不持久化）。
import { getDesktopBridge } from '../../desktop/bridge'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import { useComfyuiPreviewStore } from './store/comfyuiPreviewStore'
import { narrateProgress } from '../observability/narrate'
import { useProjectCanvasStore } from '../project/projectCanvasStore'

type ComfyuiProgressEventLike = {
  nodeId?: string
  promptId?: string
  projectId?: string
  kind?: string
  percent?: number
  currentClass?: string
  startedNodes?: number
  totalNodes?: number
  queueAhead?: number
  previewDataUrl?: string
}

let unsubscribe: (() => void) | null = null

export function initComfyuiProgressBridge(): void {
  if (unsubscribe) return
  const on = getDesktopBridge()?.tasks?.onComfyuiProgress
  if (!on) return
  unsubscribe = on((raw) => {
    const event = raw as ComfyuiProgressEventLike
    const nodeId = (event?.nodeId || '').trim()
    const taskId = event?.promptId?.trim()
    if (!nodeId || !taskId) return
    const previews = useComfyuiPreviewStore.getState()
    if (event.kind === 'done') {
      previews.clearPreview(taskId)
      return
    }
    if (event.projectId && event.projectId !== useProjectCanvasStore.getState().projectId) return
    const store = useGenerationCanvasStore.getState()
    const node = store.nodes.find((n) => n.id === nodeId)
    // 迟到帧（已取消/已终态）直接丢，别把 idle 节点又抬回 running。
    if (!node || (node.status !== 'running' && node.status !== 'queued')) return
    // Scene snapshots can contain identical node IDs. Only the run watching this provider task may receive its frames.
    if ((node.progress?.taskId || node.runs?.[0]?.taskId) !== taskId) return
    if (event.kind === 'preview' && event.previewDataUrl) {
      previews.setPreview(taskId, event.previewDataUrl)
      return
    }
    if (event.kind === 'queue') {
      store.setNodeProgress(nodeId, {
        phase: 'comfyui-queued',
        percent: 0,
        ...(taskId ? { taskId } : {}),
        message: narrateProgress('comfyui-queued', { queueAhead: event.queueAhead }),
      })
      return
    }
    if (event.kind === 'progress') {
      store.setNodeProgress(nodeId, {
        phase: 'comfyui-node',
        ...(typeof event.percent === 'number' ? { percent: event.percent } : {}),
        ...(taskId ? { taskId } : {}),
        message: narrateProgress('comfyui-node', {
          currentClass: event.currentClass,
          startedNodes: event.startedNodes,
          totalNodes: event.totalNodes,
        }),
      })
    }
  })
}
