import { describe, expect, it } from 'vitest'
import { isChatNearBottom } from './useChatAutoScroll'

describe('isChatNearBottom', () => {
  it('treats the bottom and the follow threshold as sticky', () => {
    expect(isChatNearBottom({ scrollHeight: 1000, scrollTop: 600, clientHeight: 400 })).toBe(true)
    expect(isChatNearBottom({ scrollHeight: 1000, scrollTop: 510, clientHeight: 400 })).toBe(true)
  })

  it('stops following after the reader scrolls well above the newest message', () => {
    expect(isChatNearBottom({ scrollHeight: 1000, scrollTop: 300, clientHeight: 400 })).toBe(false)
  })
})
