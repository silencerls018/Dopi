import { expect, it, vi } from 'vitest'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { initComfyuiProgressBridge } from './comfyuiProgressBridge'
import type { GenerationCanvasNode } from './model/generationCanvasTypes'
import { clearComfyuiCancel, isComfyuiCancelRequested, requestComfyuiCancel } from './runner/comfyuiTaskControl'
import { useComfyuiPreviewStore } from './store/comfyuiPreviewStore'
import { useGenerationCanvasStore } from './store/generationCanvasStore'

const tasks = vi.hoisted(() => ({
  onComfyuiProgress: vi.fn((_handler: (raw: unknown) => void) => () => {}),
  comfyuiInterrupt: vi.fn(async (_id: string) => {}),
}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ tasks }) }))

it('keeps late frames, completion and cancellation on their own run when switching between identical node IDs', () => {
  const node = (taskId: string): GenerationCanvasNode => ({
    id: 'same-id', title: '听证室', kind: 'image', position: { x: 0, y: 0 }, status: 'running',
    runs: [{ id: 'run-' + taskId, taskId, status: 'running', startedAt: 1, updatedAt: 1 }],
  })
  const enter = (canvasId: string) => {
    useProjectCanvasStore.setState({ projectId: 'film', activeCanvasId: canvasId })
    useGenerationCanvasStore.setState({ nodes: [node(canvasId)] })
  }
  initComfyuiProgressBridge()
  const handle = tasks.onComfyuiProgress.mock.calls[0][0]
  const emit = (promptId: string, data: object) => handle({ projectId: 'film', nodeId: 'same-id', promptId, ...data })
  enter('01B')
  emit('01B', { kind: 'preview', previewDataUrl: 'image-01B' })
  enter('02')
  emit('02', { kind: 'preview', previewDataUrl: 'image-02' })
  emit('01B', { kind: 'progress', percent: 91 })
  emit('01B', { kind: 'preview', previewDataUrl: 'late-image' })
  expect(useGenerationCanvasStore.getState().nodes[0].progress).toBeUndefined()
  expect(useComfyuiPreviewStore.getState().byTask).toEqual({ '01B': 'image-01B', '02': 'image-02' })
  emit('01B', { kind: 'done' })
  expect(useComfyuiPreviewStore.getState().byTask).toEqual({ '02': 'image-02' })
  emit('02', { kind: 'progress', percent: 12 })
  expect(useGenerationCanvasStore.getState().nodes[0].progress).toMatchObject({ taskId: '02', percent: 12 })
  requestComfyuiCancel(useGenerationCanvasStore.getState().nodes[0])
  expect(tasks.comfyuiInterrupt).toHaveBeenCalledExactlyOnceWith('02')
  expect(isComfyuiCancelRequested('run-01B')).toBe(false)
  expect(isComfyuiCancelRequested('run-02')).toBe(true)
  clearComfyuiCancel('run-02')
})
