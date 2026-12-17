import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { addVideoAudioSplitResult } from './videoAudioSplitResult'
import type { VideoAudioSplitJob } from '../../../../electron/video/videoAudioSplitContract'
import { registerInsertionViewport } from '../store/insertionViewport'
import { getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
const context = vi.hoisted(() => ({ projectId: 'project', canvasId: 'canvas' }))
vi.mock('../../project/workbenchProjectSession', () => ({ getActiveWorkbenchProjectId: () => context.projectId }))
vi.mock('../../project/projectCanvasIdentity', () => ({ getActiveProjectCanvasIdentity: () => ({ id: context.canvasId }) }))
const job: VideoAudioSplitJob = { requestId: 'job', projectId: 'project', canvasId: 'canvas', sceneName: '1-1', sourceNodeId: 'source',
  sourceResultId: 'result', sourceUrl: 'source.mp4', startedAt: 1, state: 'success',
  audio: { url: 'oxlyc-local://asset/project/audio.m4a', contentType: 'audio/mp4', durationSeconds: 1 } }
const legacy = { ...job, video: { url: 'oxlyc-local://asset/project/video.mp4', contentType: 'video/mp4', durationSeconds: 1 } }
beforeEach(() => {
  context.projectId = 'project'; context.canvasId = 'canvas'
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ id: 'source', title: 'Original', kind: 'video', categoryId: 'shots',
    position: { x: 200, y: 200 }, prompt: 'keep me', result: { id: 'result', type: 'video', url: 'source.mp4', createdAt: 1 } }], edges: [], groups: [] })
})
describe('extracted audio delivery', () => {
  it('preserves the source, adds only the selected audio and supports undo / redo', () => {
    const before = structuredClone(useGenerationCanvasStore.getState().nodes[0])
    expect(addVideoAudioSplitResult(job)).toBe('added')
    let store = useGenerationCanvasStore.getState()
    expect(store.nodes).toHaveLength(2)
    expect(store.nodes[0]).toEqual(before)
    expect(store.nodes[1]).toMatchObject({ kind: 'audio', result: { type: 'audio', url: job.audio!.url },
      meta: { durationSec: 1, sourceNodeId: 'source', audioMime: 'audio/mp4' } })
    expect(store.selectedNodeIds).toEqual(['split-job-audio'])
    expect(addVideoAudioSplitResult(job)).toBe('existing')
    store.undo()
    store = useGenerationCanvasStore.getState()
    expect(store.nodes).toEqual([before])
    store.redo()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
  })
  it('defers until the owning project and canvas are active', () => {
    context.projectId = 'other'; expect(addVideoAudioSplitResult(job)).toBe('deferred')
    context.projectId = 'project'; context.canvasId = 'other'; expect(addVideoAudioSplitResult(job)).toBe('deferred')
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    context.canvasId = 'canvas'; expect(addVideoAudioSplitResult(job)).toBe('added')
  })
  it('runtime metadata and automatic model defaults do not steal the undo step, user edits still do', () => {
    addVideoAudioSplitResult(job)
    const store = useGenerationCanvasStore.getState()
    store.updateNode('split-job-audio', { meta: { durationSec: 1.00001, modelKey: 'default' } }, { undo: false })
    store.updateNode('split-job-audio', { title: 'Renamed by user' })
    store.undo()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    expect(useGenerationCanvasStore.getState().nodes[1].title).not.toBe('Renamed by user')
    store.undo()
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
  })
  it('never revives a deleted source on receipt retry', () => {
    useGenerationCanvasStore.getState().deleteNode('source')
    expect(addVideoAudioSplitResult(job)).toBe('source_missing')
  })
  it('delivers only audio for a pending receipt from a previous version', () => {
    expect(addVideoAudioSplitResult(legacy)).toBe('added')
    expect(useGenerationCanvasStore.getState().nodes.map(node => node.id)).toEqual(['source', 'split-job-audio'])
  })
  it('preserves an existing legacy muted video and does not recreate a deleted audio node', () => {
    const store = useGenerationCanvasStore.getState()
    store.restoreGraph([{ ...store.nodes[0], id: 'split-job-video' }], [])
    expect(addVideoAudioSplitResult(legacy)).toBe('existing')
    expect(useGenerationCanvasStore.getState().nodes.map(node => node.id)).toEqual(['source', 'split-job-video'])
  })
  it('keeps the result clear of crowded existing nodes even when the visible area is full', () => {
    const unregister = registerInsertionViewport(() => ({ x: 0, y: 0, width: 800, height: 600 }))
    try {
      const source = useGenerationCanvasStore.getState().nodes[0]
      useGenerationCanvasStore.getState().restoreGraph([1, 2, 3].map(index => ({ ...source, id: `blocker-${index}`, position: { x: 200 + index * 400, y: 200 } })), [])
      addVideoAudioSplitResult(job)
      const nodes = useGenerationCanvasStore.getState().nodes
      for (const node of nodes.filter(row => row.meta?.splitJobId)) {
        const size = getGenerationNodeFootprintSize(node.kind, node.size, node)
        for (const other of nodes.filter(row => row.id !== node.id)) {
          const otherSize = getGenerationNodeFootprintSize(other.kind, other.size, other)
          const overlap = node.position.x < other.position.x + otherSize.width && node.position.x + size.width > other.position.x
            && node.position.y < other.position.y + otherSize.height && node.position.y + size.height > other.position.y
          expect(overlap).toBe(false)
        }
      }
    } finally { unregister() }
  })
})
