import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTHOR_WECHAT, copyAuthorWeChat } from './supportContact'

afterEach(() => vi.unstubAllGlobals())

describe('public author contact clipboard action', () => {
  it('copies only the configured contact, without collecting error details', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await expect(copyAuthorWeChat()).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledExactlyOnceWith(AUTHOR_WECHAT)
  })

  it('reports a denied or missing clipboard without throwing from error UI', async () => {
    vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } })
    await expect(copyAuthorWeChat()).resolves.toBe(false)
    vi.stubGlobal('navigator', {})
    vi.stubGlobal('document', undefined)
    await expect(copyAuthorWeChat()).resolves.toBe(false)
  })
})
