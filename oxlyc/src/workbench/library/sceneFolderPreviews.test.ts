import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DesktopAssetDto } from '../../desktop/bridge'
import { scenePreviewUrls, watchSceneFolders } from './sceneFolderPreviews'

function image(id: string, relativePath = '1-1/images/' + id, projectId = 'p'): DesktopAssetDto {
  return {
    id, projectId, name: id, userId: 'local', createdAt: '2026-01-01', updatedAt: '',
    data: { relativePath, url: 'file-' + id, metadata: 'not used for previews' },
  }
}

function setup() {
  vi.useFakeTimers()
  const unsubscribe = vi.fn()
  let notify!: (event: { projectId: string }) => void
  const assets = {
    list: vi.fn().mockResolvedValue({ items: [image('next')], cursor: null }),
    onUpdated: (fn: typeof notify) => { notify = fn; return unsubscribe },
  }
  const publish = vi.fn()
  return { assets, publish, unsubscribe, update: (projectId = 'p') => notify({ projectId }),
    watch: () => watchSceneFolders(assets, 'p', publish) }
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('project scene covers', () => {
  it('groups pages safely, ignores other projects and keeps only image references', async () => {
    const { assets, watch, publish } = setup()
    assets.list.mockResolvedValueOnce({ items: [
      image('first', '1-1\\images\\first.png'), image('unrelated', 'assets/item.png'),
      image('stray', '1-1/images/not-mine', 'q'), image('special', '__proto__/images/special.png'),
    ], cursor: '2' })
    const stop = watch()
    await vi.advanceTimersByTimeAsync(0)
    stop()
    expect(assets.list).toHaveBeenLastCalledWith({ projectId: 'p', cursor: '2', limit: 500 })
    expect(publish).toHaveBeenCalledOnce()
    const folders = publish.mock.calls[0][0]
    expect(folders.size).toBe(2)
    expect(folders.get('1-1')).toEqual(['first', 'next'].map(id => ({ url: 'file-' + id, createdAt: Date.parse('2026-01-01') })))
    expect(folders.get('__proto__')[0].url).toBe('file-special')
  })

  it('does not request another page or publish after leaving a project', async () => {
    const { assets, watch, publish, unsubscribe } = setup()
    assets.list.mockResolvedValueOnce({ items: [], cursor: 'stale' })
    const stop = watch()
    stop()
    await vi.runAllTimersAsync()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(assets.list).toHaveBeenCalledOnce()
    expect(publish).not.toHaveBeenCalled()
  })

  it('merges 500 rapid updates, discards the old response and cancels scheduled refresh on disposal', async () => {
    const { assets, watch, update, publish } = setup()
    let complete!: () => void
    assets.list.mockReturnValueOnce(new Promise(resolve => {
      complete = () => resolve({ items: [image('obsolete')], cursor: 'stale' })
    }))
    const stop = watch()
    for (let n = 0; n < 500; n++) update()
    await vi.advanceTimersByTimeAsync(200)
    expect(assets.list).toHaveBeenCalledOnce()
    complete()
    await vi.advanceTimersByTimeAsync(85)
    expect(assets.list).toHaveBeenCalledTimes(2)
    expect(assets.list.mock.calls[1][0].cursor).toBeNull()
    expect(publish).toHaveBeenCalledOnce()
    expect(publish.mock.calls[0][0].get('1-1')[0].url).toBe('file-next')
    update('q')
    await vi.advanceTimersByTimeAsync(85)
    update()
    stop()
    await vi.runAllTimersAsync()
    expect(assets.list).toHaveBeenCalledTimes(2)
  })

  it('keeps a complete snapshot on a failed refresh or looping cursor and can recover', async () => {
    const { assets, watch, update, publish } = setup()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const stop = watch()
    await vi.advanceTimersByTimeAsync(0)
    assets.list.mockRejectedValueOnce(new Error('I/O'))
    update()
    await vi.advanceTimersByTimeAsync(85)
    assets.list.mockResolvedValue({ items: [], cursor: 'same' })
    update()
    await vi.advanceTimersByTimeAsync(85)
    expect(warn).toHaveBeenCalledTimes(2)
    expect(publish).toHaveBeenCalledOnce()
    expect(assets.list).toHaveBeenCalledTimes(4)
    assets.list.mockResolvedValue({ items: [], cursor: null })
    update()
    await vi.advanceTimersByTimeAsync(85)
    expect(publish).toHaveBeenLastCalledWith(new Map())
    stop()
  })

  it('combines node history with folder images while skipping damaged legacy nodes', () => {
    const entry = (url: string, createdAt: number, type = 'image') => ({ url, createdAt, type })
    const nodes = [null, { result: entry('latest', 8), history: [entry('mid', 5), entry('video', 6, 'video')] },
      { history: true }, { result: entry('first', 3) }]
    const folder = [entry('first', 1), entry('pre', 2), entry('mid', 4)]
    expect(scenePreviewUrls(nodes as unknown as Parameters<typeof scenePreviewUrls>[0], folder)).toEqual(['first', 'pre', 'latest'])
  })
})
