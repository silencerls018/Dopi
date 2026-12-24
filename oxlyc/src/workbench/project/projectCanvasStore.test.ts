import { beforeEach, describe, expect, it } from 'vitest'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { normalizePayload } from './projectNormalize'
import {
  createProjectCanvas,
  hydrateProjectCanvases,
  releaseProjectCanvases,
  renameProjectCanvas,
  deleteProjectCanvas,
  deleteProjectCanvases,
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

  it('只在成功切换或新建时记录刚离开的画布，改名、重复点击和保存不影响记录', () => {
    const state = useProjectCanvasStore.getState
    hydrateProjectCanvases('project-a', createDefaultWorkbenchProjectPayload())
    const first = state().activeCanvasId
    expect(state().previousCanvasId).toBeNull()
    const second = createProjectCanvas('第二场')
    expect(state()).toMatchObject({ activeCanvasId: second.id, previousCanvasId: first })
    expect(switchProjectCanvas('不存在')).toBe(false)
    expect(switchProjectCanvas(second.id)).toBe(true)
    expect(renameProjectCanvas(first, '开场')).toBe(true)
    expect(state().canvases.find(c => c.id === state().previousCanvasId)?.name).toBe('开场')
    expect(serializeProjectCanvases()).not.toHaveProperty('previousCanvasId')
    expect(state().previousCanvasId).toBe(first)
    expect(switchProjectCanvas(first)).toBe(true)
    expect(state()).toMatchObject({ activeCanvasId: first, previousCanvasId: second.id })
    expect(switchProjectCanvas(second.id)).toBe(true)
    expect(state()).toMatchObject({ activeCanvasId: second.id, previousCanvasId: first })
  })

  it('删除当前或上一张画布后不将其他幸存画布当作上一个操作目标', () => {
    const state = useProjectCanvasStore.getState
    hydrateProjectCanvases('project-a', createDefaultWorkbenchProjectPayload())
    const first = state().activeCanvasId
    const second = createProjectCanvas('第二场')
    const third = createProjectCanvas('第三场')
    expect(deleteProjectCanvas(first)).toBe(true)
    expect(state().previousCanvasId).toBe(second.id)
    expect(deleteProjectCanvas(second.id)).toBe(true)
    expect(state()).toMatchObject({ activeCanvasId: third.id, previousCanvasId: null })
    const fourth = createProjectCanvas('第四场')
    const fifth = createProjectCanvas('第五场')
    expect(deleteProjectCanvases([fifth.id, '不存在'])).toBe(false)
    expect(state().previousCanvasId).toBe(fourth.id)
    expect(deleteProjectCanvas(fifth.id)).toBe(true)
    expect(state()).toMatchObject({ activeCanvasId: third.id, previousCanvasId: null })
  })

  it('关闭或重新加载项目时清空导航历史，即便画布 ID 相同', () => {
    hydrateProjectCanvases('project-a', createDefaultWorkbenchProjectPayload())
    const second = createProjectCanvas('第二场')
    const payload = { ...createDefaultWorkbenchProjectPayload(), ...serializeProjectCanvases() }
    hydrateProjectCanvases('project-b', payload)
    expect(useProjectCanvasStore.getState()).toMatchObject({ activeCanvasId: second.id, previousCanvasId: null })
    switchProjectCanvas('canvas-1-1')
    expect(useProjectCanvasStore.getState().previousCanvasId).toBe(second.id)
    releaseProjectCanvases()
    expect(useProjectCanvasStore.getState().previousCanvasId).toBeNull()
  })

  it('场次说明随画布保存、切换和重开，旧项目或异常说明不影响场号及节点', () => {
    const entry = { id: 'a', name: '2-1', createdAt: 1, updatedAt: 1, snapshot: snapshot('first') }
    const sceneSummary = '林岚穿着工装衬衫逃出修理厂'
    const payload = normalizePayload({
      generationCanvas: entry.snapshot, activeGenerationCanvasId: 'a',
      generationCanvases: [
        { ...entry, sceneSummary },
        { ...entry, id: 'b', name: '2-2', snapshot: snapshot('second') },
        { ...entry, id: 'c', name: '2-3', sceneSummary: ['损坏的说明'] },
      ],
    })
    useGenerationCanvasStore.getState().restoreSnapshot(hydrateProjectCanvases('project-a', payload))
    expect(switchProjectCanvas('b')).toBe(true)
    const saved = JSON.stringify({ ...payload, ...serializeProjectCanvases() })
    releaseProjectCanvases()
    const restored = hydrateProjectCanvases('project-a', normalizePayload(JSON.parse(saved)))
    expect(restored.nodes[0].id).toBe('second')
    expect(useProjectCanvasStore.getState().canvases.map(c => [c.name, c.sceneSummary])).toEqual([
      ['2-1', sceneSummary], ['2-2', undefined], ['2-3', undefined],
    ])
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
