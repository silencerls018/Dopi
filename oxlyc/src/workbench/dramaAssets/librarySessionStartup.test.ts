import { expect, it, vi } from 'vitest'
import { activeDramaGenerationAssets, reserveAssets, watchDramaGenerationAssets } from './generationActivity'
import { LibrarySession, type LibraryDocument } from './librarySession'

// Shot reference sync imports the session at startup, before the user opens a generation tool.
vi.mock('./generation', () => { throw new Error('Loaded asset generation from the library session') })
vi.mock('./generationBatchPersistence', () => { throw new Error('Loaded batch execution from the library session') })
const api = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ dramaAssets: api }) }))

it('tracks reservations independently by project, batch and subscriber', () => {
  const snapshots: (ReadonlySet<string> | undefined)[] = []
  const stop = watchDramaGenerationAssets('P', () => snapshots.push(activeDramaGenerationAssets('P')))
  const releaseFirst = reserveAssets('P', ['A', 'B'])
  const releaseOther = reserveAssets('Q', ['A'])
  const releaseSecond = reserveAssets('P', ['C'])
  releaseFirst('C')
  releaseFirst('A')
  releaseFirst('A')
  expect(activeDramaGenerationAssets('Q')).toEqual(new Set(['A']))
  releaseOther('A')
  releaseSecond('C')
  releaseFirst('B')
  stop()
  const nextListener = vi.fn()
  const stopNext = watchDramaGenerationAssets('P', nextListener)
  stop()
  const releaseNext = reserveAssets('P', ['D'])
  releaseNext('D')
  stopNext()
  expect(nextListener).toHaveBeenCalledTimes(2)
  expect(snapshots).toEqual([new Set(['A', 'B']), new Set(['A', 'B', 'C']), new Set(['B', 'C']), new Set(['B']), undefined])
})

it('cleans each saved batch item with its final receipt without importing the execution engine', async () => {
  const profile = { mode: 'asset', source: '资产提示词', fingerprint: '' } as const
  const doc: LibraryDocument = {
    version: 1, layout: {},
    library: { version: 1, title: '剧', scenes: [], assets: ['A', 'B'].map(id => ({
      id, name: id, canonicalName: id, category: 'scene', prompt: id, subject: id, subjectId: id,
      sourceName: id, sourcePrompt: id, scope: '', usages: [], variant: '', states: [],
      archived: false, isLead: false, dependencies: [],
    })) },
    generation: {
      A: { status: 'recoverable', batchId: 'saved', history: [] },
      B: { status: 'running', batchId: 'saved', history: [] },
    },
    generationBatches: {
      saved: { id: 'saved', total: 2, remaining: ['A', 'B'], settings: {},
        writing: { A: { prompt: 'one', profile }, B: { prompt: 'two', profile } } },
    },
  }
  api.read.mockResolvedValue({ revision: 1, document: doc })
  api.write.mockImplementation(async (_project, revision) => ({ ok: true, revision: revision + 1 }))
  const session = new LibrarySession('P')
  await session.load()
  await session.record('A', { history: [], status: 'review' })
  expect(session.snapshot().document?.generationBatches?.saved).toEqual({
    id: 'saved', total: 2, remaining: ['B'], settings: {}, writing: { B: { prompt: 'two', profile } },
  })
  await session.record('B', { history: [], status: 'ready' })
  expect(session.snapshot().document?.generationBatches).toEqual({})
  expect(doc.generationBatches?.saved.remaining).toEqual(['A', 'B'])
  expect(api.write).toHaveBeenCalledTimes(2)
})
