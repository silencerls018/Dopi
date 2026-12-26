import { afterEach, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { handleCapabilityApply } from '../../src/workbench/capability/capabilityApplyHandler'
import { canvasContextResult } from './canvasContext'
import { canvasReadView } from './canvasReadView'
import { canvasRevision } from './canvasRevision'
import { dispatch } from './dispatcher'
import { createRendererGateway } from './gateway'
import { readProjectCanvas } from './projectCanvasOperations'
import * as renderer from './rendererBridge'
import { toolFailure } from './mcpErrors'
import { CanvasOperations } from '../ai/directCanvas/operations'
import type { CoreMessage } from 'ai'
import { checkPromptApplyReply, promptNotApplied } from '../shared/canvasPromptApply'

vi.mock('../../src/workbench/project/workbenchProjectSession', () => ({
  getActiveWorkbenchProjectId: () => 'project', isWorkbenchProjectPersistenceReady: () => true,
}))
vi.mock('../../src/workbench/project/projectCanvasStore', () => ({
  useProjectCanvasStore: { getState: () => ({
    activeCanvasId: 'current', projectId: 'project',
    canvases: [{ id: 'current', name: '前台' }, { id: 'background', name: '后台', snapshot: { nodes: [], edges: [] } }],
  }) },
}))

afterEach(() => { vi.restoreAllMocks() })

it('keeps 11 wired picture names visible and repairs a bad video reference in the same turn without a second node', async () => {
  const titles = ['1', '2', '3', '4', '5', '6', '7', '8', '造型定稿·人物三视图', '10', '场景']
  const images = titles.map((title, i) => ({
    id: 'source-' + i, title, kind: 'image' as const, position: { x: 500 * i, y: 0 }, categoryId: 'shots',
    result: { id: 'r' + i, type: 'image' as const, url: 'oxlyc-local://asset/project/assets/imported/' + i + '.png' },
  }))
  const video = { id: 'shot', title: '九人群像', kind: 'video' as const, prompt: '原稿', position: { x: 0, y: 500 }, categoryId: 'shots' }
  const edges = images.map((source, order) => ({
    id: 'e' + order, source: source.id, target: video.id, order, mode: 'reference' as const,
  }))
  canvas.getState().restoreSnapshot({ nodes: [...images, video], edges, groups: [], selectedNodeIds: [] })
  vi.spyOn(renderer, 'requestRenderer').mockImplementation(async (op, data) =>
    structuredClone(await handleCapabilityApply(op, structuredClone(data))))
  const gateway = createRendererGateway('project')
  const ctx = { makeGateway: () => gateway, runTask: vi.fn() }
  const view = canvasReadView(await readProjectCanvas(gateway, video.id), { nodeId: video.id })
  expect(view).toMatchObject({ connectedImageTitles: titles, totalLinks: 11, prompt: '原稿' })
  expect(JSON.stringify(view)).not.toContain('oxlyc-local://')
  const operations = new CanvasOperations()
  const messages: CoreMessage[] = []
  const node = () => canvas.getState().nodes.find(n => n.id === video.id)!
  const edit = async (id: string, names: string[]) => {
    const prompt = '[素材引用]\n' + names.map(title => '@' + title + ' 参考').join('\n') + '\n[画面要求]\n运镜依次展示人物 1 到 9。'
    const params = { projectId: 'project', nodeId: video.id, targetCanvasId: 'current', prompt, version: 'version' in view ? view.version : '' }
    const call = { type: 'tool-call' as const, toolName: 'oxlyc_canvas_run', toolCallId: id,
      args: { name: 'oxlyc_set_node_prompt', arguments: params } }
    await operations.handle([call], messages, { listTools: async () => [], callTool: async () => {
      try {
        const value = await dispatch('canvas.setPrompt', params, ctx)
        return { content: [{ type: 'text', text: JSON.stringify(value) }] }
      } catch (error) { return toolFailure(error, 'execute', false) }
    } }, new AbortController().signal, false)
    const response = messages.at(-1)
    if (response?.role !== 'tool') throw new Error('missing response')
    return JSON.parse(String(response.content[0].result))
  }
  expect(await edit('initial', titles.map((_, i) => String(i + 1)))).toMatchObject({
    code: 'prompt_reference_missing', performed: false, message: expect.stringContaining('@9'),
  })
  expect(node().prompt).toBe('原稿')
  expect(await edit('corrected', titles)).toMatchObject({ changed: true })
  expect(node().prompt).toContain('运镜依次展示人物 1 到 9。')
  expect(node().meta?.videoAssetBindings).toHaveLength(11)
  expect(canvas.getState().nodes).toHaveLength(12)
  expect(canvas.getState().edges).toHaveLength(11)
  expect(ctx.runTask).not.toHaveBeenCalled()
})

it('never treats a stale or unverified write receipt as permission to repeat it', () => {
  const refusal = promptNotApplied('video', 'missing', 'private/path?t=123')
  expect(JSON.stringify(refusal)).not.toContain('private')
  for (const invalid of [null, {}, { ...refusal, nodeId: 'other' }, { ...refusal, performed: true }, { ...refusal, phase: 'save' }]) {
    expect(() => checkPromptApplyReply(invalid, 'video')).toThrow('无法确认')
  }
  expect(() => checkPromptApplyReply(promptNotApplied('video', 'changed'), 'video')).toThrow('画布已变化')
})

it('uses the actual live store selection outside the document, with matching prompt and conditional-write revisions', async () => {
  canvas.getState().restoreSnapshot({
    nodes: ['one', 'two'].map((id, i) => ({
      id, title: id, kind: 'image', prompt: id + '-prompt', position: { x: 500 * i, y: 0 }, categoryId: 'shots',
    })),
    edges: [], groups: [], selectedNodeIds: ['two'],
  })
  // Clone each way as IPC would. Both actual gateway and renderer run here.
  vi.spyOn(renderer, 'requestRenderer').mockImplementation(async (op, data) =>
    structuredClone(await handleCapabilityApply(op, structuredClone(data))))
  const gateway = createRendererGateway('project')
  const ctx = { makeGateway: () => gateway, runTask: vi.fn() }
  const call = (method: string, args: Record<string, unknown>) => dispatch(method, { projectId: 'project', ...args }, ctx)
  const context = { selectedOnly: true, include: ['version'] }
  const first = canvasContextResult(await call('canvas.read.v2', { context }))
  expect(first).toMatchObject({ selectionSource: 'live', selectedCount: 0, nodes: [] })
  canvas.getState().selectNodes(['one'])
  const selected = canvasContextResult(await call('canvas.read.v2', { context: { ...context, since: first.viewToken } }))
  if (selected.unchanged) throw new Error('expected selection change')
  const exact = canvasReadView(await readProjectCanvas(gateway, 'one'), { nodeId: 'one' })
  expect(exact).toMatchObject({ prompt: 'one-prompt', version: selected.nodes[0].version })
  expect(selected).toMatchObject({ revision: first.revision, selectedCount: 1, nodes: [{ id: 'one' }] })
  expect(selected.revision).toBe(canvasRevision(await gateway.readDoc()))
  const background = await call('canvas.read.v2', { context, targetCanvasId: 'background' })
  expect(background).toMatchObject({ targetCanvasId: 'background', selectionSource: 'unavailable', nodes: [] })
  expect(background).not.toHaveProperty('canUndo')
  const edit = { ifRevision: selected.revision, operations: [{ type: 'update', nodeId: 'one', title: '换名' }] }
  expect(await call('canvas.edit.v2', { ...edit, dryRun: true })).toMatchObject({ status: 'preview', revision: selected.revision })
  expect(canvas.getState().nodes[0].title).toBe('one')
  const result = await call('canvas.edit.v2', edit)
  const verified = canvasContextResult(await call('canvas.read.v2', { context }))
  expect(verified).toMatchObject({ nodes: [{ id: 'one', title: '换名' }], canUndo: true })
  expect(verified.revision).not.toBe(selected.revision)
  expect(result).toMatchObject({ verification: 'matched', revision: verified.revision })
  await expect(call('canvas.edit.v2', edit)).rejects.toMatchObject({ reason: 'revision_changed' })
  expect(canvas.getState().selectedNodeIds).toEqual(['one'])
  expect(canvas.getState().readDocumentSnapshot()).not.toHaveProperty('selectedNodeIds')
  expect(canvas.getState().readDocumentSnapshot()).not.toHaveProperty('capabilitySession')
  expect(ctx.runTask).not.toHaveBeenCalled()
})
