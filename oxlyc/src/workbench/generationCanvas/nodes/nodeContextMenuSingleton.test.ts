import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  claimNodeContextMenu,
  releaseNodeContextMenu,
  resetNodeContextMenuSingletonForTests,
} from './nodeContextMenuSingleton'

describe('node context menu singleton', () => {
  beforeEach(resetNodeContextMenuSingletonForTests)

  it('closes the previous node menu whenever a different node opens one', () => {
    const first = {}
    const second = {}
    const closeFirst = vi.fn()
    const closeSecond = vi.fn()

    claimNodeContextMenu(first, closeFirst)
    claimNodeContextMenu(second, closeSecond)

    expect(closeFirst).toHaveBeenCalledOnce()
    expect(closeSecond).not.toHaveBeenCalled()
  })

  it('does not let an old owner release the newer menu', () => {
    const first = {}
    const second = {}
    const closeSecond = vi.fn()

    claimNodeContextMenu(first, vi.fn())
    claimNodeContextMenu(second, closeSecond)
    releaseNodeContextMenu(first)
    claimNodeContextMenu({}, vi.fn())

    expect(closeSecond).toHaveBeenCalledOnce()
  })
})
