import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createMusicImportQueue } from './musicImportQueue'
import type { MusicImport, MusicTarget } from './musicContract'

const folders: string[] = []
afterEach(() => { folders.splice(0).forEach((folder) => fs.rmSync(folder, { recursive: true, force: true })) })
const target: MusicTarget = { projectId: 'p', canvasId: 'c', canvasName: '场一', categoryId: 'shots' }
function harness() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'music-queue-'))
  folders.push(folder)
  const filePath = path.join(folder, 'music.wav')
  fs.writeFileSync(filePath, 'test-audio')
  const pending: MusicImport[] = []
  const deps = { pending, persist: vi.fn(), target: vi.fn(async () => target), deliver: vi.fn(async (item: MusicImport) => ({ canvasName: item.target!.canvasName })), publish: vi.fn() }
  return { ...deps, queue: createMusicImportQueue(deps), item: { filePath, title: '配乐', target, license: 'license' } }
}
describe('music adoption queue', () => {
  it('delivers immediately to the captured canvas and deduplicates repeated adoption', async () => {
    const h = harness()
    expect(await h.queue.enqueue(h.item)).toEqual({ imported: true, queued: false, canvasName: '场一' })
    expect(await h.queue.enqueue(h.item)).toMatchObject({ imported: true })
    expect(h.deliver).toHaveBeenCalledTimes(1)
    expect(h.deliver.mock.calls[0][0]).toMatchObject({ target, license: 'license' })
    expect(h.pending).toHaveLength(0)
  })
  it('queues without a canvas, then keeps the first destination across retries', async () => {
    const h = harness()
    h.target.mockRejectedValueOnce(new Error('no canvas'))
    expect(await h.queue.enqueue({ ...h.item, target: undefined })).toEqual({ imported: false, queued: true })
    const id = h.pending[0].id
    h.deliver.mockRejectedValueOnce(new Error('renderer closed'))
    await h.queue.flush()
    expect(h.pending[0].target).toEqual(target)
    h.target.mockResolvedValue({ ...target, canvasId: 'other' })
    await h.queue.flush()
    expect(h.deliver.mock.calls.at(-1)?.[0]).toMatchObject({ id, target })
    expect(h.pending).toHaveLength(0)
  })
  it('does not let an unavailable project block adoption into an open canvas', async () => {
    const h = harness()
    h.deliver.mockImplementation(async (item) => {
      if (item.target?.projectId === 'closed') throw new Error('closed project')
      return { canvasName: item.target!.canvasName }
    })
    await h.queue.enqueue({ ...h.item, target: { ...target, projectId: 'closed' } })
    expect(await h.queue.enqueue(h.item)).toMatchObject({ imported: true })
    expect(h.pending).toHaveLength(1)
    expect(h.pending[0].target?.projectId).toBe('closed')
  })
  it('coalesces concurrent adoption while waiting for a renderer acknowledgement', async () => {
    const h = harness()
    let finish!: (value: { canvasName: string }) => void
    h.deliver.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const first = h.queue.enqueue(h.item)
    const second = h.queue.enqueue(h.item)
    expect(h.pending).toHaveLength(1)
    finish({ canvasName: '场一' })
    expect(await first).toMatchObject({ imported: true })
    expect(await second).toMatchObject({ imported: true })
    expect(h.deliver).toHaveBeenCalledTimes(1)
  })
  it('rejects missing and non-audio files before persisting an import', async () => {
    const h = harness()
    await expect(h.queue.enqueue({ ...h.item, filePath: h.item.filePath + '.missing' })).rejects.toThrow()
    const text = h.item.filePath + '.txt'
    fs.writeFileSync(text, 'text')
    await expect(h.queue.enqueue({ ...h.item, filePath: text })).rejects.toThrow('音乐文件')
    expect(h.persist).not.toHaveBeenCalled()
  })
})
