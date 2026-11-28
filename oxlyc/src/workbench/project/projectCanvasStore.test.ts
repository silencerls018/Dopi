import { beforeEach, describe, expect, it } from 'vitest'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import {
  createProjectCanvas,
  hydrateProjectCanvases,
  releaseProjectCanvases,
  renameProjectCanvas,
  deleteProjectCanvas,
  serializeProjectCanvases,
  switchProjectCanvas,
  useProjectCanvasStore,
} from './projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode, GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'

function snapshot(id: string): GenerationCanvasSnapshot {
  const node: GenerationCanvasNode = { id, kind: 'text', title: id, prompt: '', position: { x: 0, y: 0 } }
  return { nodes: [node], edges: [], groups: [], selectedNodeIds: [] }
}

describe('projectCanvasStore', () => {
  beforeEach(() => {
    releaseProjectCanvases()
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
  })

  it('把旧项目的单 generationCanvas 兼容为 1-1', () => {
    const payload = { ...createDefaultWorkbenchProjectPayload(), generationCanvas: snapshot('legacy') }
    const active = hydrateProjectCanvases('project-a', payload)
    expect(active.nodes[0]?.id).toBe('legacy')
    expect(useProjectCanvasStore.getState().canvases).toMatchObject([{ id: 'canvas-1-1', name: '1-1' }])
  })

  it('新建场次前保存当前画布，切换后各画布内容互不覆盖', () => {
    const payload = { ...createDefaultWorkbenchProjectPayload(), generationCanvas: snapshot('scene-1-node') }
    const initial = hydrateProjectCanvases('project-a', payload)
    useGenerationCanvasStore.getState().restoreSnapshot(initial)
    const firstId = useProjectCanvasStore.getState().activeCanvasId

    const second = createProjectCanvas('1-2')
    expect(useGenerationCanvasStore.getState().nodes).toEqual([])
    useGenerationCanvasStore.getState().restoreSnapshot(snapshot('scene-2-node'))

    expect(switchProjectCanvas(firstId)).toBe(true)
    expect(useGenerationCanvasStore.getState().nodes[0]?.id).toBe('scene-1-node')
    expect(switchProjectCanvas(second.id)).toBe(true)
    expect(useGenerationCanvasStore.getState().nodes[0]?.id).toBe('scene-2-node')

    const serialized = serializeProjectCanvases()
    expect(serialized.activeGenerationCanvasId).toBe(second.id)
    expect(serialized.generationCanvases?.map((entry) => entry.name)).toEqual(['1-1', '1-2'])
  })

  it('场次改名会更新资产 URL，且不允许删除最后一个场次', () => {
    const image = snapshot('image')
    image.nodes[0] = {
      ...image.nodes[0], kind: 'image',
      result: { id: 'r1', type: 'image', url: 'oxlyc-local://asset/project-a/1-1/images/a.png', createdAt: 1 },
    }
    const active = hydrateProjectCanvases('project-a', { ...createDefaultWorkbenchProjectPayload(), generationCanvas: image })
    useGenerationCanvasStore.getState().restoreSnapshot(active)
    expect(renameProjectCanvas('canvas-1-1', '第一场')).toBe(true)
    expect(useGenerationCanvasStore.getState().nodes[0]?.result?.url).toContain('/%E7%AC%AC%E4%B8%80%E5%9C%BA/images/')
    expect(deleteProjectCanvas('canvas-1-1')).toBe(false)
    const second = createProjectCanvas('第二场')
    expect(deleteProjectCanvas(second.id)).toBe(true)
  })
})
