// ComfyUI 任务的取消登记 + ws 进度 watch 帮手（P 轨 · 2026-08-01 拍板遮罩取消）。
// 取消语义：① /interrupt + /queue delete（主进程 best-effort 双发）② 本地登记 runId → 轮询下一 tick
// 抛 ComfyuiTaskCancelledError（免费查询即刻停，不等 20min 硬超时）③ setNodeStatus(id,'idle') 走
// 既有 cancelled 语义（canvasRunActions：最新 run 标 cancelled、节点回 idle，不进红色错误桶）。
import { getDesktopBridge } from '../../../desktop/bridge'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { captureGenerationOrigin, generationRunTarget, originDocument } from './generationOwner'
import { useComfyuiPreviewStore } from '../store/comfyuiPreviewStore'

const cancelRequested = new Set<string>()

/** 渲染层侧的「这是不是一台 ComfyUI」判据——与主进程 catalog/types.isComfyuiVendor 同口径（前缀）。
 *  两端各一份是刻意的：渲染层不 import electron 侧模块；改一处必同步另一处（此注释即约定）。 */
const COMFYUI_VENDOR_KEY = 'comfyui-local'
export function isComfyuiVendorKey(vendorKey: string | null | undefined): boolean {
  return typeof vendorKey === 'string' && (vendorKey === COMFYUI_VENDOR_KEY || vendorKey.startsWith(`${COMFYUI_VENDOR_KEY}-`))
}

export class ComfyuiTaskCancelledError extends Error {
  constructor() {
    super('已取消')
    this.name = 'ComfyuiTaskCancelledError'
  }
}

export function isComfyuiTaskCancelledError(error: unknown): error is ComfyuiTaskCancelledError {
  return error instanceof Error && error.name === 'ComfyuiTaskCancelledError'
}

export function isComfyuiCancelRequested(runId: string): boolean {
  return cancelRequested.has(runId)
}

export function clearComfyuiCancel(runId: string): void {
  cancelRequested.delete(runId)
}

/** 遮罩取消按钮入口。prompt_id 优先读 node.progress.taskId，回落 runs[0].taskId（progress 是整体替换、run 是保底）。 */
export function requestComfyuiCancel(node: Pick<GenerationCanvasNode, 'id' | 'title' | 'runs' | 'progress'>,
  origin = captureGenerationOrigin(node.title)): void {
  const runId = node.runs?.[0]?.id
  const current = originDocument(origin)?.nodes.find(candidate => candidate.id === node.id)
  if (!current || current.runs?.[0]?.id !== runId || (current.status !== 'running' && current.status !== 'queued')) return
  const promptId = (current.progress?.taskId || current.runs?.[0]?.taskId || '').trim()
  if (!runId && (!promptId || promptId !== node.progress?.taskId)) return
  cancelRequested.add(runId || JSON.stringify([origin.projectId, origin.canvasId, node.id, promptId]))
  const tasks = getDesktopBridge()?.tasks
  if (promptId) {
    void tasks?.comfyuiInterrupt?.(promptId).catch(() => undefined)
    void tasks?.comfyuiUnwatch?.(promptId).catch(() => undefined)
    useComfyuiPreviewStore.getState().clearPreview(promptId)
  }
  generationRunTarget(origin, node.id, runId).status('idle')
}

/** 提交拿到 prompt_id 后登记 ws 进度（fire-and-forget：桥不在/失败 = 没有进度，轮询照常兜底）。 */
export function watchComfyuiProgress(payload: {
  promptId: string
  nodeId: string
  projectId?: string
  taskKind?: string
  modelKey?: string | null
  /** 多实例：跑这个任务的那台 ComfyUI 的 vendorKey。 */
  vendorKey?: string
}): void {
  void getDesktopBridge()?.tasks?.comfyuiWatch?.(payload).catch(() => undefined)
}

export function unwatchComfyuiProgress(promptId: string): void {
  useComfyuiPreviewStore.getState().clearPreview(promptId)
  void getDesktopBridge()?.tasks?.comfyuiUnwatch?.(promptId).catch(() => undefined)
}
