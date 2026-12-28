import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeRunStatus } from '../../model/generationCanvasTypes'
import type { GenerationQueueBatch, GenerationQueueEntry } from '../../runner/generationQueueStore'
import { generationMark } from './generationLabels'
import { combineGeneration, projectActivity, sceneGeneration } from './sceneGeneration'

const owner = { projectId: 'one', canvasId: '07' }
const empty = { local: new Map(), desktop: [] }
const batch: GenerationQueueBatch = {
  id: 'batch', owner, createdAt: 1, total: 1, cancelRequested: false, paused: false, consecutiveFailures: 0,
}
const queue = (state?: GenerationQueueEntry['state']) => ({
  batches: { batch },
  entries: state ? [{ id: 'batch:node', batchId: 'batch', nodeId: 'node', waveIndex: 0, state, enqueuedAt: 1, runId: 'job' }] : [],
})
function node(kind: GenerationCanvasNode['kind'], status: GenerationNodeRunStatus = 'success'): GenerationCanvasNode {
  const type = kind === 'audio' || kind === 'video' ? kind : 'image'
  return {
    id: 'node', kind, title: kind, position: { x: 0, y: 0 }, status: status === 'cancelled' ? 'idle' : status,
    runs: [{ id: 'job', status, resultId: 'fresh', startedAt: 1, updatedAt: 2 }],
    result: { type, id: 'fresh', assetId: 'asset', createdAt: 2 },
  }
}

describe('scene and episode generation indicators', () => {
  it('scopes jobs by project and canvas and counts a job only once across queue, renderer and desktop', () => {
    const nodes = [node('video', 'running')]
    const desktop = [
      { ...owner, runId: 'job', mediaKind: 'video' as const },
      { ...owner, projectId: 'other', runId: 'another', mediaKind: 'image' as const },
    ]
    const work = projectActivity('one', { local: new Map([['job', owner]]), desktop }, queue('running'))
    expect(sceneGeneration(nodes, work.get('07'))).toEqual({ phase: 'running', video: 1, image: 0, audio: 0 })
    expect(generationMark(sceneGeneration(nodes, work.get('08')))).toBeUndefined()
    expect(projectActivity('other', empty, queue('running')).size).toBe(0)
    expect(sceneGeneration(nodes, work.get('07')).video).toBe(1)
  })

  it('tracks desktop work before any node arrives and ignores non-media jobs and legacy owner-only events', () => {
    const desktop = [owner, { ...owner, runId: 'chat', mediaKind: 'other' as const },
      { ...owner, runId: 'speech', mediaKind: 'audio' as const }]
    const work = projectActivity('one', { ...empty, desktop }, queue())
    expect(sceneGeneration([], work.get('07'))).toEqual({ phase: 'running', video: 0, image: 0, audio: 1 })
    expect(sceneGeneration([], projectActivity('one', { ...empty, desktop: [owner] }, queue()).get('07')).phase).toBe('idle')
  })

  it('resolves queued image variants and recovered jobs without treating imported files as generations', () => {
    const pending = projectActivity('one', empty, queue('queued')).get('07')
    for (const kind of ['character', 'scene', 'image', 'keyframe'] as const) {
      const imported = [{ ...node(kind), runs: [] }]
      expect(sceneGeneration(imported).phase).toBe('idle')
      expect(sceneGeneration(imported, pending)).toMatchObject({ phase: 'queued', image: 1 })
      expect(sceneGeneration(imported, projectActivity('one', empty, queue('cancelled')).get('07')).phase).toBe('idle')
    }
    const local = new Map([['job', owner]])
    const recovering = projectActivity('one', { ...empty, local }, queue()).get('07')
    expect(sceneGeneration([node('audio', 'recoverable')], recovering)).toMatchObject({ phase: 'running', audio: 1 })
  })

  it('ignores transcription, text and 3D jobs', () => {
    const pending = projectActivity('one', empty, queue('queued')).get('07')
    const audio = { ...node('audio', 'running'), meta: { modelKey: 'oxlyc-audio', archetype: { id: 'oxlyc-audio', modeId: 'transcribe' } } }
    expect(sceneGeneration([audio, node('text', 'running'), node('model3d', 'running')], pending).phase).toBe('idle')
  })

  it.each(['recoverable', 'error', 'cancelled', 'running', 'queued'] as const)(
    'never uses an older success to mark a %s job as done or stale work as live', status => {
      const retry = node('image', status)
      retry.runs!.push({ ...retry.runs![0], id: 'previous', status: 'success' })
      const value = sceneGeneration([retry, node('audio')])
      expect(value.phase).toBe('incomplete')
      expect(generationMark(value)).toBeUndefined()
    },
  )

  it('requires usable media from this run, including after choosing a different history item', () => {
    const image = node('image')
    const fresh = image.result!
    const old = { ...fresh, id: 'old' }
    for (const result of [undefined, old, { ...fresh, assetId: undefined }, { ...fresh, downloadStatus: 'failed' as const }]) {
      expect(sceneGeneration([node('video'), { ...image, result }]).phase).toBe('incomplete')
    }
    expect(sceneGeneration([{ ...image, result: old, history: [fresh] }])).toMatchObject({ phase: 'done', image: 1 })
  })

  it('only marks an episode complete when all latest media runs have succeeded', () => {
    const done = sceneGeneration([node('audio'), node('image')])
    const incomplete = sceneGeneration([node('video', 'error')])
    const queued = sceneGeneration([node('video')], projectActivity('one', empty, queue('queued')).get('07'))
    const running = sceneGeneration([node('image', 'running')], projectActivity('one', empty, queue('running')).get('07'))
    expect(combineGeneration([done, incomplete, queued, running, running])).toEqual({ phase: 'running', image: 2, video: 0, audio: 0 })
    expect(combineGeneration([queued, incomplete, done])).toEqual(queued)
    expect(combineGeneration([incomplete, done])).toEqual(incomplete)
    expect(combineGeneration([sceneGeneration([]), done, done])).toEqual({ phase: 'done', video: 0, image: 2, audio: 2 })
  })
})
