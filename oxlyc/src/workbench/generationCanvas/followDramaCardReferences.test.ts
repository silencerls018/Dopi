import { expect, it } from 'vitest'
import { synchronizeProjectCardReferences } from './followDramaCardReferences'
import { createDefaultWorkbenchProjectPayload } from '../project/projectRecordSchema'
import {
  hydrateProjectCanvases,
  serializeProjectCanvases,
  useProjectCanvasStore,
} from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from './store/generationCanvasStore'
import type { GenerationCanvasSnapshot } from './model/generationCanvasTypes'
import { reconcileCanvasMagicReferences } from './nodes/automaticMagicReferences'
import { dramaReferenceAssets } from '../assets/useDramaVideoReferences'

it('saves a repair to all scenes, keeps the live edit, and follows the next final after reopening and auto-linking', () => {
  const project = 'test-library',
    old = 'oxlyc-local://asset/' + project + '/.oxlyc/drama-media/old.png'
  const chip = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
  const snapshot = (id: string): GenerationCanvasSnapshot => ({
    nodes: [
      {
        id,
        kind: 'video',
        title: id,
        position: { x: 0, y: 0 },
        prompt: '[素材引用]\n' + chip(old) + ' Valeria；',
        meta: { videoAssetBindings: [{ id: 'gala', name: 'Valeria Vance', tag: 'Valeria Vance' }] },
      },
    ],
    edges: [],
    groups: [],
  })
  const payload = {
    ...createDefaultWorkbenchProjectPayload(),
    activeGenerationCanvasId: 'a',
    generationCanvases: ['a', 'b'].map((id) => ({
      id,
      name: id,
      createdAt: 1,
      updatedAt: 1,
      snapshot: snapshot(id),
    })),
  }
  const active = hydrateProjectCanvases(project, payload)
  const store = useGenerationCanvasStore
  store.getState().restoreSnapshot(active)
  store.setState({ isReady: true })
  store.getState().updateNode('a', { prompt: active.nodes[0].prompt + '\n固定文字：新编辑' })
  for (const color of ['blue', 'green']) {
    const url = old.replace('old.png', color + '.png')
    const directory = [
      {
        id: 'gala',
        name: 'Valeria Vance',
        aliases: [],
        category: 'character' as const,
        canvasIds: [],
        sceneIds: [],
        imageUrl: url,
        finalImageUrl: url,
      },
    ]
    const revision = store.getState().persistRevision
    synchronizeProjectCardReferences(project, directory)
    expect(store.getState().persistRevision).toBe(revision + 1)
    reconcileCanvasMagicReferences(dramaReferenceAssets(project, directory), true)
    const saved = serializeProjectCanvases()
    expect(saved.activeGenerationCanvasId).toBe('a')
    expect(saved.generationCanvases!.map((canvas) => canvas.snapshot.nodes[0].prompt)).toEqual([
      '[素材引用]\n' + chip(url) + ' Valeria；\n固定文字：新编辑',
      '[素材引用]\n' + chip(url) + ' Valeria；',
    ])
    expect(useProjectCanvasStore.getState().canvases[1].snapshot.nodes[0].meta?.videoAssetBindings).toMatchObject([
      { referencePolicy: 'follow' },
    ])
    store.getState().restoreSnapshot(hydrateProjectCanvases(project, { ...payload, ...saved }))
    store.setState({ isReady: true })
  }
})
