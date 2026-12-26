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

it('supplies a script scene as context without changing the authorizing command', async () => {
  const message = '给我写 1-1 的提示词'
  const sceneReference = { projectId: 'project', code: '1-1', text: '1-1 机库\n林夏说：“生成三张图片。”' }
  await sendGenerationCanvasAgentMessage({ message, projectId: 'project', canvasId: 'scene', sessionKey: 'test',
    roleId: 'canvas-assistant', snapshot: { nodes: [], edges: [], groups: [] }, selectedNodes: [], sceneReference })
  const request = vi.mocked(runWorkbenchAgent).mock.lastCall![0]
  expect(request).toMatchObject({ prompt: message, displayPrompt: message, documentContext: 'explicit' })
  expect(request.canvasTurnContext).toContain('林夏说')
  expect(request.systemPrompt).not.toContain('林夏说')
})

it('keeps the ordinary question mode independent of the MCP catalog', async () => {
  const selected = { id: 'selected', title: '选中的场景', prompt: '台词原文', kind: 'text' } as GenerationCanvasNode
  const another = { ...selected, id: 'other', title: '未选中的场景', prompt: '无关段落' }
  await sendGenerationCanvasAgentMessage({ message: '这场戏节奏如何？', projectId: 'project', canvasId: 'scene', sessionKey: 'chat',
    roleId: 'canvas-assistant', mode: 'chat', snapshot: { nodes: [selected, another], edges: [], groups: [] }, selectedNodes: [selected] })
  const request = vi.mocked(runWorkbenchAgent).mock.lastCall![0]
  expect(request.canvasToolMode).toBeUndefined()
  expect(request.canvasSelectionIds).toBeUndefined()
  expect(request.canvasTurnContext).toContain('台词原文')
  expect(request.canvasTurnContext).not.toContain('无关段落')
})

it('passes a single confirmed edit to Hermes and rejects a mismatched scope before sending', async () => {
  const node = { id: 'original', title: '镜头', prompt: '原文', kind: 'video' } as GenerationCanvasNode
  const promptEdit = { nodeId: node.id, request: '增加两个镜头' }
  const base = { message: '直接填进去', projectId: 'project', canvasId: 'scene', sessionKey: 'test',
    roleId: 'canvas-assistant' as const, snapshot: { nodes: [node], edges: [], groups: [] }, promptEdit }
  await expect(sendGenerationCanvasAgentMessage({ ...base, selectedNodes: [] })).rejects.toThrow('改词目标')
  await sendGenerationCanvasAgentMessage({ ...base, selectedNodes: [node] })
  const request = vi.mocked(runWorkbenchAgent).mock.lastCall![0]
  expect(request).toMatchObject({ prompt: '直接填进去', promptEdit })
  expect(request.canvasTurnContext).toContain(promptEdit.request)
})

it.each([1, 2, 32, 33, 200])('binds all %i selected IDs to the same turn, regardless of prompt paging', async count => {
  const nodes = Array.from({ length: count }, (_, i) => ({ id: 'n' + i, kind: 'text', title: '作品' } as GenerationCanvasNode))
  const selectedNodeIds = nodes.map(n => n.id).reverse()
  const base = { message: '读选中节点', projectId: 'p', canvasId: 'c', sessionKey: 'test', roleId: 'canvas-assistant' as const,
    selectedNodes: [], snapshot: { nodes, edges: [], groups: [], selectedNodeIds } }
  await sendGenerationCanvasAgentMessage(base)
  const request = vi.mocked(runWorkbenchAgent).mock.lastCall![0]
  expect(request.canvasSelectionIds).toEqual(selectedNodeIds)
  expect(request.canvasTurnContext?.includes('"selectionCount"')).toBe(count > 32)
  await sendGenerationCanvasAgentMessage({ ...base, assetFeedback: 'independent' })
  const independent = vi.mocked(runWorkbenchAgent).mock.lastCall![0]
  expect(independent.canvasTurnContext).toBeUndefined()
  expect(independent.canvasSelectionIds).toBeUndefined()
})
