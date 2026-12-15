// ComfyUI 活预览帧的会话级瞬态存储（P 轨）。刻意独立于画布主 store：
// 预览帧是高频瞬态（≤2fps 的 dataURL），绝不进 node.meta / 持久化 project.json——
// 关掉项目/终态即弃。GeneratingOverlay 订阅它；comfyuiProgressBridge 写它。
import { create } from 'zustand'

type ComfyuiPreviewState = {
  byTask: Record<string, string>
  setPreview: (taskId: string, dataUrl: string) => void
  clearPreview: (taskId: string) => void
}

export const useComfyuiPreviewStore = create<ComfyuiPreviewState>((set) => ({
  byTask: {},
  setPreview: (taskId, dataUrl) =>
    set((state) => ({ byTask: { ...state.byTask, [taskId]: dataUrl } })),
  clearPreview: (taskId) =>
    set((state) => {
      if (!(taskId in state.byTask)) return state
      const next = { ...state.byTask }
      delete next[taskId]
      return { byTask: next }
    }),
}))
