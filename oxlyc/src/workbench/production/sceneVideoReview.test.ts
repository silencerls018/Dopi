import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { ProductionRun } from '../../../electron/productionRun/productionRunTypes'
import { productionSceneOwners, sceneReviewShots } from './sceneVideoReview'

const node = (id: string, shotIndex: number): GenerationCanvasNode => ({ id, title: id, kind: 'video', categoryId: 'shots',
  shotIndex, position: { x: 0, y: 0 }, result: { id: 'take-' + id, type: 'video', url: 'https://cdn.example/' + id, createdAt: 1 } })
describe('scene review', () => {
  it('keeps planned shot order, excludes reference proxies and deduplicates versions', () => {
    const first = node('first', 1)
    first.history = [first.result!, { ...first.result!, id: 'early' }, { ...first.result!, id: 'thumbnail', type: 'image' }]
    const reference = node('proxy', 2); reference.meta = { projectReferenceProxy: true }
    const pending = node('pending', 3); delete pending.result
    const shots = sceneReviewShots([pending, reference, first])
    expect(shots.map(shot => shot.id)).toEqual(['first', 'pending'])
    expect(shots[0].takes.map(take => take.id)).toEqual(['take-first', 'early'])
    expect(shots[1].takes).toEqual([])
  })

  it('finds run-owned canvases from job nodes, provider tasks or saved video artifacts, without an active-scene fallback', () => {
    const first = node('first', 1), second = node('second', 2)
    first.result!.taskId = 'remote-1'
    const scenes = [{ id: 'one', nodes: [first] }, { id: 'two', nodes: [second] }]
    const run = { jobs: [{ providerTaskId: 'remote-1' }], artifacts: [] } as unknown as ProductionRun
    expect(productionSceneOwners(run, scenes)).toEqual(['one'])
    expect(productionSceneOwners({ ...run, artifacts: [{ kind: 'video', artifactId: 'take-second' }] } as ProductionRun, scenes)).toEqual(['one', 'two'])
    expect(productionSceneOwners({ jobs: [], artifacts: [] }, scenes)).toEqual([])
  })
})
