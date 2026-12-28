import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import i18n from '../../i18n'
import { confirmDialog } from '../../design/confirmDialogStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { hydrateProjectCanvases, useProjectCanvasStore } from './projectCanvasStore'
import { applyAssistantSceneDeletion, confirmAssistantSceneDeletion } from './assistantSceneDeletion'

vi.mock('../../design/confirmDialogStore', () => ({ confirmDialog: vi.fn() }))
const ids = Array.from({ length: 17 }, (_, i) => 'scene-' + i)
const entry = (id: string, count: number) => ({ id, name: id, createdAt: 1, updatedAt: 1, snapshot: {
  nodes: Array.from({ length: count }, (_, i) => ({ id: id + '-' + i, title: '视频 ' + i, kind: 'video' as const, position: { x: 0, y: 0 } })),
  edges: [], groups: [] } })

beforeEach(() => {
  vi.mocked(confirmDialog).mockReset().mockResolvedValue(true)
  const canvases = [entry('1-21', 1), ...ids.map((id, i) => entry(id, i === 3 ? 55 : 3))]
  const initial = hydrateProjectCanvases('test', { ...createDefaultWorkbenchProjectPayload(),
    activeGenerationCanvasId: ids[0], generationCanvases: canvases })
  useGenerationCanvasStore.getState().restoreSnapshot(initial)
})

afterEach(async () => { await i18n.changeLanguage('zh-CN') })

it('keeps the exact scene names, consequences and counts in English for one or many scenes', async () => {
  await i18n.changeLanguage('en')
  const original = useProjectCanvasStore.getState().canvases
  useProjectCanvasStore.setState({ canvases: original.map(scene => scene.id === '1-21'
    ? { ...scene, name: '保留 $& {{name}}' } : scene) })
  vi.mocked(confirmDialog).mockResolvedValue(false)
  expect(await confirmAssistantSceneDeletion('test', ids[0], ['1-21'])).toBeNull()
  expect(confirmDialog).toHaveBeenLastCalledWith(expect.objectContaining({
    title: 'Delete 1 subproject?', message: expect.stringContaining('1 node will be removed'),
    items: ['保留 $& {{name}} (1 node)'], confirmLabel: 'Delete 1 subproject', cancelLabel: 'Cancel', tone: 'danger',
  }))
  expect(await confirmAssistantSceneDeletion('test', ids[0], [ids[0], ids[1]])).toBeNull()
  expect(confirmDialog).toHaveBeenLastCalledWith(expect.objectContaining({
    title: 'Delete 2 subprojects?', confirmLabel: 'Delete 2 subprojects',
    message: expect.stringContaining('6 nodes will be removed from the project. This cannot be undone. Images and videos on disk will be kept.'),
  }))
  await expect(confirmAssistantSceneDeletion('test', ids[0], [...ids, '1-21'])).rejects.toThrow('Keep at least one canvas')
  expect(useProjectCanvasStore.getState().canvases).toHaveLength(18)
})

it('confirms all named scenes together, counts extra live nodes and keeps the unrelated scene intact', async () => {
  const graph = useGenerationCanvasStore.getState()
  const snapshot = graph.readDocumentSnapshot()
  graph.restoreSnapshot({ ...snapshot, nodes: [...snapshot.nodes, entry('extra', 1).snapshot.nodes[0]] })
  const approval = await confirmAssistantSceneDeletion('test', ids[0], ids)
  expect(confirmDialog).toHaveBeenCalledOnce()
  expect(confirmDialog).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('104 个节点'),
    items: expect.arrayContaining(['scene-3（55 个节点）', 'scene-0（4 个节点）']) }))
  const receipt = await applyAssistantSceneDeletion('test', ids[0], ids, approval, async () => {})
  expect(receipt.deleted.map(s => s.id)).toEqual(ids)
  expect(receipt.nodeCount).toBe(104)
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe('1-21')
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.id)).toEqual(['1-21-0'])
  expect(useProjectCanvasStore.getState().canvases.map(s => s.id)).toEqual(['1-21'])
})

it('keeps every scene on cancellation, stale targets, changed contents or an attempt to remove the last canvas', async () => {
  vi.mocked(confirmDialog).mockResolvedValueOnce(false)
  expect(await confirmAssistantSceneDeletion('test', ids[0], ids)).toBeNull()
  await expect(confirmAssistantSceneDeletion('test', ids[0], ['missing'])).rejects.toThrow('不在当前项目')
  await expect(confirmAssistantSceneDeletion('test', ids[0], [...ids, '1-21'])).rejects.toThrow('至少需要')
  const approval = await confirmAssistantSceneDeletion('test', ids[0], ids)
  const graph = useGenerationCanvasStore.getState()
  graph.restoreSnapshot({ ...graph.readDocumentSnapshot(), nodes: [] })
  await expect(applyAssistantSceneDeletion('test', ids[0], ids, approval, async () => {})).rejects.toThrow('已变化')
  expect(useProjectCanvasStore.getState().canvases).toHaveLength(18)
})

it('restores the approved scenes and the active document after a failed save', async () => {
  const approval = await confirmAssistantSceneDeletion('test', ids[0], ids)
  await expect(applyAssistantSceneDeletion('test', ids[0], ids, approval, async () => { throw new Error('保存失败') })).rejects.toThrow('保存失败')
  expect(useProjectCanvasStore.getState().canvases.map(entry => entry.id)).toEqual(['1-21', ...ids])
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(ids[0])
  expect(useGenerationCanvasStore.getState().nodes).toHaveLength(3)
})
