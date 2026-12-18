import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setDesktopActiveProjectId } from '../desktop/activeProject'
import { bindDramaImage } from '../workbench/dramaAssets/persistence'
import { canRecoverOriginal, recoverOriginal, subscribeOriginalRecovery } from './recoverOriginal'

const mocks = vi.hoisted(() => ({ invalidate: vi.fn(), recover: vi.fn(), image: vi.fn() }))
vi.mock('./assetThumbnailCache', () => ({ assetThumbnailCache: { invalidateUnavailable: mocks.invalidate } }))
vi.mock('../desktop/bridge', () => ({ getDesktopBridge: () => ({
  dramaAssets: { recoverOriginal: mocks.recover, image: mocks.image },
}) }))

const key = '.oxlyc/drama-media/' + 'a'.repeat(64) + '.png'
const url = 'oxlyc-local://asset/p/' + key
beforeEach(() => { vi.clearAllMocks(); setDesktopActiveProjectId('p') })
afterEach(() => setDesktopActiveProjectId(null))

it('deduplicates explicit recovery and refreshes only the original that was found', async () => {
  const same = vi.fn(), other = vi.fn()
  const stop = subscribeOriginalRecovery(url + '?v=42', same)
  const stopOther = subscribeOriginalRecovery(url + 'x', other)
  try {
    mocks.recover.mockResolvedValue('not-found')
    expect(canRecoverOriginal(url)).toBe(true)
    expect(mocks.recover).not.toHaveBeenCalled()
    expect(await recoverOriginal(url)).toBe('not-found')
    expect(same).not.toHaveBeenCalled()
    expect(mocks.invalidate).not.toHaveBeenCalled()
    mocks.recover.mockResolvedValue('restored')
    expect(await Promise.all([recoverOriginal(url + '#view'), recoverOriginal(url)])).toEqual(['restored', 'restored'])
    expect(mocks.recover).toHaveBeenCalledTimes(2)
    expect(mocks.recover).toHaveBeenLastCalledWith('p', key)
    expect(same).toHaveBeenCalledTimes(1)
    expect(other).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledExactlyOnceWith(url)
  } finally { stop(); stopOther() }
})

it('refreshes a manually re-bound identical file without invoking search', async () => {
  const changed = vi.fn()
  const stop = subscribeOriginalRecovery(url, changed)
  try {
    mocks.image.mockResolvedValue({ projectId: 'p', mediaKey: key, url, name: '图' })
    await bindDramaImage('p', 'oxlyc-local://asset/p/other.png', '图')
    expect(changed).toHaveBeenCalledOnce()
    expect(mocks.recover).not.toHaveBeenCalled()
    expect(mocks.invalidate).toHaveBeenCalledWith(url)
  } finally { stop() }
})

it('ignores stale completion, foreign, unmanaged and remote files', async () => {
  for (const bad of ['https://example.com/a.png', url.replace('/p/', '/q/'), 'oxlyc-local://asset/p/assets/a.png']) {
    expect(canRecoverOriginal(bad)).toBe(false)
    await expect(recoverOriginal(bad)).rejects.toThrow()
  }
  expect(mocks.recover).not.toHaveBeenCalled()
  mocks.recover.mockResolvedValue('available')
  const pending = recoverOriginal(url)
  setDesktopActiveProjectId('q')
  await pending
  expect(mocks.invalidate).not.toHaveBeenCalled()
})
