import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BlockingGenerationQueue } from './generationQueue'
import { blockingLineArtPrompt } from '../shared/blockingLineArt'
import { inspectSceneBlocking, saveSceneBlocking } from './store'
import type { BlockingGenerationJob } from '../shared/blockingGeneration'
import type { TaskResult } from '../runtime'

const request = {
  projectId: 'project',
  sceneId: 'EP01-S01',
  modelKey: 'example',
  vendor: 'test',
  grantId: 'authorized',
}
const scope = { projectId: request.projectId, sceneId: request.sceneId }
const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
const response: TaskResult = {
  id: 'result',
  status: 'succeeded',
  assets: [{ type: 'image', url: png }],
  kind: 'text_to_image',
  raw: null,
}
let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-blocking-gen-'))
  saveSceneBlocking(root, {
    ...scope,
    expectedRevision: 0,
    patch: { movement: '走到长椅旁', A: { prompt: '开场 45°' }, B: { prompt: '走位后 45°' } },
  })
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

function harness() {
  const inspect = () => inspectSceneBlocking(root, scope)
  const provider = {
    prepare: async () => inspect(),
    inspect,
    save: saveSceneBlocking,
    validate: vi.fn<ConstructorParameters<typeof BlockingGenerationQueue>[0]['validate']>(),
    submit: vi.fn<ConstructorParameters<typeof BlockingGenerationQueue>[0]['submit']>().mockResolvedValue(response),
    query: vi.fn<ConstructorParameters<typeof BlockingGenerationQueue>[0]['query']>().mockResolvedValue(response),
    image: vi.fn(async (_job: BlockingGenerationJob, url: string) => url),
  }
  const events: BlockingGenerationJob[] = []
  const create = () => new BlockingGenerationQueue(provider, (job) => events.push(job), 1)
  const wait = async (status: BlockingGenerationJob['status']) =>
    vi.waitFor(() => expect(events.at(-1)?.status).toBe(status))
  return { provider, queue: create(), create, inspect, wait, events }
}
describe('后台站位图生成', () => {
  it('two windows share one task, one billable action per frame; B uses saved A, both delivered', async () => {
    const { queue, provider, wait, inspect } = harness()
    queue.start(root, request)
    queue.start(root, request)
    queue.list(root, request.projectId)
    await wait('complete')
    expect(provider.submit.mock.calls.map((call) => [call[1].slot, call[2], call[3]])).toEqual([
      ['A', blockingLineArtPrompt('开场 45°'), undefined],
      ['B', blockingLineArtPrompt('走位后 45°'), inspect().record!.A.image!.url],
    ])
    expect(inspect()).toMatchObject({
      readyA: true,
      readyB: true,
      record: {
        A: { image: { syncToCanvas: true } },
        B: { image: { syncToCanvas: true, referenceImageKey: inspect().record!.A.image!.mediaKey } },
      },
    })
    queue.start(root, request)
    await wait('complete')
    expect(provider.submit).toHaveBeenCalledTimes(2)
  })
  it('rejects an unsuitable reference channel before the opening frame spends', async () => {
    const { queue, provider, wait } = harness()
    provider.validate.mockImplementation(async (_job, slot) => {
      if (slot === 'B') throw new Error('不支持参考图')
    })
    queue.start(root, request)
    await wait('failed')
    expect(provider.submit).not.toHaveBeenCalled()
  })
  it('single-slot redraw preserves the previous pair on failure and only invalidates dependent B on a changed A', async () => {
    const { queue, provider, wait, inspect } = harness()
    queue.start(root, request)
    await wait('complete')
    const original = inspect().record!
    const replace = { slot: 'A' as const, mediaKey: original.A.image!.mediaKey }
    expect(() => queue.start(root, { ...request, replace, slots: ['A', 'B'] })).toThrow()
    provider.submit.mockResolvedValueOnce({ ...response, status: 'failed', assets: [], error: '额度不足' })
    queue.start(root, { ...request, replace, slots: ['A'], grantId: 'failed-attempt' })
    await wait('failed')
    expect(inspect().record).toEqual(original)
    const otherImage =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
    provider.submit.mockResolvedValueOnce({ ...response, assets: [{ type: 'image', url: otherImage }] })
    queue.start(root, { ...request, replace, slots: ['A'], grantId: 'new-attempt' })
    await wait('complete')
    expect(inspect().record!.A.image!.mediaKey).not.toBe(replace.mediaKey)
    expect(inspect().readyB).toBe(false)
    queue.start(root, { ...request, replace, slots: ['A'], grantId: 'new-attempt' })
    expect(() => queue.start(root, { ...request, replace, slots: ['A'], grantId: 'stale-selection' })).toThrow()
    expect(provider.submit.mock.calls.map((call) => call[1].slot)).toEqual(['A', 'B', 'A', 'A'])
  })
  it('after provider rejection retry submits only the missing frame', async () => {
    const { queue, provider, wait, inspect } = harness()
    provider.submit
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce({ ...response, status: 'failed', error: '额度不足', assets: [] })
    queue.start(root, request)
    await wait('failed')
    expect(inspect()).toMatchObject({ readyA: true, readyB: false })
    queue.start(root, request)
    await wait('complete')
    expect(provider.submit.mock.calls.map((call) => call[1].slot)).toEqual(['A', 'B', 'B'])
  })
  it('uses the reviewed script prompt only for the requested redraw and commits the text and image together', async () => {
    const { queue, provider, wait, inspect } = harness()
    const original = saveSceneBlocking(root, { ...scope, expectedRevision: inspect().record!.revision,
      patch: { A: { promptOrigin: 'local', description: '跪在他身边' } }, images: { A: png } }).record!
    const replace = { slot: 'A' as const, mediaKey: original.A.image!.mediaKey, draft: {
      revision: original.revision, prompt: '杰克倒地，诺亚跪在杰克身旁。', description: '诺亚跪在杰克身旁。',
    } }
    provider.submit.mockResolvedValueOnce({ ...response, status: 'failed', assets: [] })
    queue.start(root, { ...request, replace, slots: ['A'] })
    await wait('failed')
    expect(inspect().record).toEqual(original)
    queue.start(root, { ...request, grantId: 'retry-preview', replace, slots: ['A'] })
    await wait('complete')
    expect(provider.submit.mock.calls.map(call => call[2])).toEqual([blockingLineArtPrompt(replace.draft.prompt), blockingLineArtPrompt(replace.draft.prompt)])
    expect(inspect().record!.A).toMatchObject({ prompt: replace.draft.prompt, description: replace.draft.description, image: { mediaKey: replace.mediaKey } })
    expect(() => queue.start(root, { ...request, replace, slots: ['A'], grantId: 'stale-review' })).toThrow('本场提示词已更新')
  })
  it('lost receipt survives restarting; recovery and local delivery retries never submit or mint spend', async () => {
    const { queue, provider, wait, create, inspect } = harness()
    provider.submit.mockRejectedValueOnce(new Error('ECONNRESET'))
    queue.start(root, { ...request, slots: ['A'] })
    await wait('recoverable')
    const reopened = create()
    expect(reopened.list(root, request.projectId)[0].status).toBe('recoverable')
    provider.image.mockRejectedValueOnce(new Error('下载中断'))
    reopened.recover(root, scope.projectId, scope.sceneId)
    await wait('recoverable')
    reopened.recover(root, scope.projectId, scope.sceneId)
    await wait('complete')
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(provider.query).toHaveBeenCalledTimes(2)
    expect(inspect()).toMatchObject({ readyA: true, readyB: false })
  })
  it('does not deliver into a changed prompt or submit B from an obsolete plan', async () => {
    const { queue, provider, wait, inspect } = harness()
    provider.submit.mockImplementationOnce(async () => {
      saveSceneBlocking(root, {
        ...scope,
        expectedRevision: inspect().record!.revision,
        patch: { A: { prompt: '新方案' } },
      })
      return response
    })
    queue.start(root, request)
    await wait('failed')
    expect(provider.submit).toHaveBeenCalledOnce()
    expect(inspect()).toMatchObject({ readyA: false, readyB: false })
  })
})
