import { expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { runWorkbenchAgent } from '../../ai/workbenchAgentRunner'
import { sendGenerationCanvasAgentMessage } from './generationCanvasAgentClient'

vi.mock('../../ai/workbenchAgentRunner', () => ({ runWorkbenchAgent: vi.fn(async () => ({ text: '完成' })) }))
vi.mock('./availableModels', () => ({
  listAvailableModelsForAgent: async () => [],
  formatAvailableModelsForPrompt: () => 'modelKey=fixture-model',
}))

it('sends the typed message and asset source while deferring the canvas and model catalog', async () => {
  await sendGenerationCanvasAgentMessage({ message: '继续', projectId: 'project', canvasId: 'scene', sessionKey: 'test',
    roleId: 'canvas-assistant', snapshot: { nodes: [], edges: [], groups: [] },
    selectedNodes: [], assetFeedback: 'inspect', assetReference: '资产原始用词' })
  const request = vi.mocked(runWorkbenchAgent).mock.calls[0][0]
  expect(request.prompt).toBe('继续')
  expect(request.canvasToolMode).toBe('agent')
  expect(request.displayPrompt).toBe('继续')
  expect(request.canvasTurnContext).toContain('"selectedNodeIds":[]')
  expect(request.canvasTurnContext).toContain('资产原始用词')
  expect(request.canvasTurnContext).not.toContain('modelKey=fixture-model')
})

it('keeps the ordinary question mode independent of the MCP catalog', async () => {
  const selected = { id: 'selected', title: '选中的场景', prompt: '台词原文', kind: 'text' } as GenerationCanvasNode
  const another = { ...selected, id: 'other', title: '未选中的场景', prompt: '无关段落' }
  await sendGenerationCanvasAgentMessage({ message: '这场戏节奏如何？', projectId: 'project', canvasId: 'scene', sessionKey: 'chat',
    roleId: 'canvas-assistant', mode: 'chat', snapshot: { nodes: [selected, another], edges: [], groups: [] }, selectedNodes: [selected] })
  const request = vi.mocked(runWorkbenchAgent).mock.lastCall![0]
  expect(request.canvasToolMode).toBeUndefined()
  expect(request.canvasTurnContext).toContain('台词原文')
  expect(request.canvasTurnContext).not.toContain('无关段落')
})
