import { expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { listSceneCanvasNodes } from './sceneCanvasDirectory'
import { sceneCanvasTool } from '../../../electron/shared/sceneCanvasTool'
import { applyAssistantSceneRequest } from './assistantSceneCanvas'
import { useProjectCanvasStore } from './projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'

const title = 'N01｜SCENE 01A 赛前九十分钟·组1'
const script = '[素材引用]\n柜门。\n\n[Camera]\n侧拍\n\n[剧本原文]\n两只手套碰了一下。'
const video = (id: string, patch: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode =>
  ({ id, kind: 'video', title, prompt: script, position: { x: 0, y: 0 }, ...patch })
const draft = video('official', { meta: { sceneDraftKey: 'N01' } })
const imported = video('source', { title: title + '（25 秒）', meta: { markdownPromptSourceNodeId: 'md',
  markdownPromptOptionId: 'option', markdownPromptSyncStatus: 'synced', markdownLastSyncedPrompt: script } })
const scene = (id: string, ...nodes: GenerationCanvasNode[]) => ({ id, snapshot: { nodes } })

it('matches a synced Markdown import to one scoped draft and still lists every independent or edited take', () => {
  const official = scene('01A', { ...draft, prompt: script.replace('侧拍', '推近') })
  const local = scene('03A', { ...imported, prompt: applyBlockingReference(script, '站在柜门旁。') },
    video('manual', { title: imported.title }), { ...imported, id: 'different', prompt: script.replace('柜门', '冰场') },
    { ...imported, id: 'different-story', prompt: script.replace('两只手套碰了一下', '他走出房间') },
    { ...imported, id: 'rendered', history: [{ id: 'take', type: 'video', url: 'video.mp4', createdAt: 1 }] },
    video('proxy', { meta: { projectReferenceProxy: true } }))
  const rows = listSceneCanvasNodes([local, official], local, 0)
  expect(rows.map(row => [row.id, row.shotRole])).toEqual([['source','sourceCopy'], ['manual','video'], ['different','review'],
    ['different-story','review'], ['rendered','review'], ['proxy','reference']])
  expect(rows[0].sourceCopyOf).toEqual({ canvasId: '01A', nodeId: 'official', matchedBy: 'scriptExcerpt' })
  expect(rows[2].possibleSourceCopyOf).toEqual(rows[0].sourceCopyOf)
  expect(rows[3].possibleSourceCopyOf).toBeUndefined()
  expect(listSceneCanvasNodes([local, official, scene('alternate', { ...draft, id: 'official' })], local, 0, 1)[0]).toMatchObject({ shotRole: 'review' })
})

it('keeps manual videos without draft keys and reports real linked image results even on another page', () => {
  const image = video('i', { kind: 'image', meta: { sceneDraftKey: 'shot-blocking:official', blockingForVideoNodeId: 'official', modelVendor: 'sixhome', modelKey: 'sunburst' },
    status: 'success', result: { id: 'image', type: 'image', url: 'image.png', createdAt: 10 } })
  const manual = video('manual', { meta: { markdownPromptSourceNodeId: 'm', markdownPromptOptionId: 'a' }, title: '另一个镜头' })
  const origin = scene('01A', draft, manual, image, { ...image, id: 'unrelated', meta: {} },
    { ...image, id: 'mirror', meta: { ...image.meta, classificationMirrorOf: image.id } },
    { ...image, id: 'pending', status: 'queued', result: undefined, meta: { ...image.meta, sceneDraftKey: 'shot-blocking:manual', blockingForVideoNodeId: 'manual' } })
  expect(listSceneCanvasNodes([origin], origin, 0, 1)).toMatchObject([{ id: 'official', sceneDraftKey: 'N01', shotRole: 'draft',
    blockingImages: [{ id: 'i', status: 'success', hasImage: true, vendor: 'sixhome', modelKey: 'sunburst' }] }])
  expect(listSceneCanvasNodes([origin], origin, 1, 1)[0].blockingImages).toEqual([{ id: 'pending', status: 'queued', hasImage: false }])
  expect(listSceneCanvasNodes([origin], origin, 2, 1)).toMatchObject([{ id: 'i', blockingForVideoNodeId: 'official', hasImage: true }])
})

it('starts immediately after the sidebar anchor and paginates the same range without sorting scene names', () => {
  const previous = useProjectCanvasStore.getState(), canvasState = useGenerationCanvasStore.getState()
  const names = ['1-21', '01A', '01B', ...Array.from({ length: 99 }, (_, i) => '镜头 ' + (99 - i))]
  const canvases = names.map((name, i) => ({ id: 'canvas-' + i, name, createdAt: 1, updatedAt: 1, snapshot: { nodes: [], groups: [], edges: [] } }))
  const read = (args: Record<string, unknown>) => {
    const { request } = sceneCanvasTool.build({ action: 'list', ...args })
    return applyAssistantSceneRequest('test', 'canvas-0', request)
  }
  try {
    useProjectCanvasStore.setState({ projectId: 'test', activeCanvasId: 'canvas-0', canvases })
    useGenerationCanvasStore.setState({ isReady: true, nodes: [], groups: [], edges: [] })
    const first = read({ afterScene: '1-21' })
    expect(first).toMatchObject({ nextOffset: 100 })
    expect(first.entries?.slice(0, 2)).toMatchObject([{ name: '01A', sidebarPosition: 2 }, { name: '01B', sidebarPosition: 3 }])
    expect(read({ afterScene: 'canvas-0', offset: 100 })).toMatchObject({ entries: [{ name: '镜头 1', sidebarPosition: 102 }], nextOffset: null })
    expect(read({ afterScene: '镜头 1' })).toMatchObject({ entries: [], nextOffset: null })
    expect(() => read({ afterScene: '丢失的画布' })).toThrow('未找到')
    expect(() => read({ afterScene: '1-21', scene: '01A' })).toThrow('只传 scene')
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe('canvas-0')
  } finally {
    useProjectCanvasStore.setState(previous)
    useGenerationCanvasStore.setState(canvasState)
  }
})
import { applyBlockingReference } from '../../../electron/shared/blockingShot'
