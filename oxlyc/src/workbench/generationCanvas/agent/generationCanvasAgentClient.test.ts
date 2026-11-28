import { expect, it, vi } from 'vitest'
import { runWorkbenchAgent } from '../../ai/workbenchAgentRunner'
import { sendGenerationCanvasAgentMessage } from './generationCanvasAgentClient'

vi.mock('../../ai/workbenchAgentRunner', () => ({ runWorkbenchAgent: vi.fn(async () => ({ text: '完成' })) }))
vi.mock('./availableModels', () => ({
  listAvailableModelsForAgent: async () => [],
  formatAvailableModelsForPrompt: () => 'modelKey=fixture-model',
}))

it('sends the typed Hermes message and keeps the live catalog and asset source in turn context', async () => {
  await sendGenerationCanvasAgentMessage({ message: '继续', projectId: 'project', canvasId: 'scene', sessionKey: 'test',
    roleId: 'canvas-assistant', snapshot: { nodes: [], edges: [], groups: [] },
    selectedNodes: [], assetFeedback: 'inspect', assetReference: '资产原始用词' })
  const request = vi.mocked(runWorkbenchAgent).mock.calls[0][0]
  expect(request.prompt).toBe('继续')
  expect(request.displayPrompt).toBe('继续')
  expect(request.canvasTurnContext).toContain('画布当前为空')
  expect(request.canvasTurnContext).toContain('资产原始用词')
  expect(request.canvasTurnContext).toMatch(/modelKey=fixture-model$/)
})
