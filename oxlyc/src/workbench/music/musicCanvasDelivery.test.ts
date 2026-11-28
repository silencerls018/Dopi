import { beforeEach, describe, expect, it } from 'vitest'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'
import {
  createProjectCanvas,
  hydrateProjectCanvases,
  releaseProjectCanvases,
  serializeProjectCanvases,
  useProjectCanvasStore,
} from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { deliverMusicToCanvas } from './musicCanvasDelivery'
import type { MusicDelivery } from '../../../electron/music/musicContract'
import { useWorkbenchStore } from '../workbenchStore'

function delivery(): MusicDelivery {
  return {
    id: 'test-import',
    target: { projectId: 'p', canvasId: 'canvas-1-1', canvasName: '1-1', categoryId: 'shots' },
    asset: { id: 'a', name: '配乐', data: { url: 'oxlyc-local://asset/p/music.wav', relativePath: 'music.wav' } },
    license: 'Test license',
  }
}
describe('music canvas delivery', () => {
  beforeEach(() => {
    releaseProjectCanvases()
    const snapshot = hydrateProjectCanvases('p', createDefaultWorkbenchProjectPayload())
    useGenerationCanvasStore.getState().restoreSnapshot(snapshot)
    useWorkbenchStore.getState().setActiveCategoryId('shots')
  })
  it('adds a playable music node once even when the acknowledgement is retried', () => {
    deliverMusicToCanvas(delivery())
    deliverMusicToCanvas(delivery())
    const nodes = useGenerationCanvasStore.getState().nodes.filter((n) => n.meta?.musicImportId === 'test-import')
    expect(nodes).toHaveLength(1)
    expect(nodes[0]).toMatchObject({
      kind: 'audio',
      categoryId: 'audio',
      status: 'success',
      meta: { audioTag: 'music', license: 'Test license' },
      result: { type: 'audio', url: delivery().asset.data.url },
    })
    expect(useWorkbenchStore.getState().activeCategoryId).toBe('audio')
  })
  it('keeps the captured destination after the user switches canvases', () => {
    const newCanvas = createProjectCanvas('second')
    deliverMusicToCanvas(delivery())
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(newCanvas.id)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
    const saved = serializeProjectCanvases()
    expect(saved.generationCanvases?.find((c) => c.id === 'canvas-1-1')?.snapshot.nodes).toHaveLength(1)
    expect(saved.generationCanvases?.find((c) => c.id === 'canvas-1-1')?.snapshot.nodes[0].categoryId).toBe('audio')
    expect(useWorkbenchStore.getState().activeCategoryId).toBe('shots')
  })
  it('reuses and reveals the builtin sound group instead of creating another category', () => {
    const workbench = useWorkbenchStore.getState()
    const count = workbench.categories.length
    workbench.setCategories(workbench.categories.map((category) => category.id === 'audio' ? { ...category, isHidden: true } : category))
    deliverMusicToCanvas(delivery())
    expect(useWorkbenchStore.getState().categories).toHaveLength(count)
    expect(useWorkbenchStore.getState().categories.find((category) => category.id === 'audio')?.isHidden).toBe(false)
  })
  it('rejects another project instead of placing the music in the wrong canvas', () => {
    const item = delivery()
    item.target.projectId = 'other'
    expect(() => deliverMusicToCanvas(item)).toThrow('目标项目')
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })
})
