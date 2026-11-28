import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import type { WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import { WritingDirectoryWatch, writingSkillsChangedChannel } from './writingDirectoryWatch'

it('shares one watcher, debounces editor saves, follows a new directory, and stops on project departure', () => {
  vi.useFakeTimers()
  const listeners: (() => void)[] = []
  const watchers: Array<EventEmitter & { close: ReturnType<typeof vi.fn> }> = []
  const fakeWatch = vi.spyOn(fs, 'watch').mockImplementation(((_dir: string, _options: unknown, callback: () => void) => {
    const watcher = Object.assign(new EventEmitter(), { close: vi.fn() })
    watchers.push(watcher)
    listeners.push(callback)
    return watcher
  }) as typeof fs.watch)
  try {
    const observe = new WritingDirectoryWatch()
    const makeWindow = () => Object.assign(new EventEmitter(), { isDestroyed: () => false, send: vi.fn() })
    const a = makeWindow(), b = makeWindow()
    observe.select('collection')
    expect(fakeWatch).not.toHaveBeenCalled()
    observe.observe(a as unknown as WebContents, 'A', 'collection')
    observe.observe(a as unknown as WebContents, 'A', 'collection')
    observe.observe(b as unknown as WebContents, 'B', 'collection')
    expect(fakeWatch).toHaveBeenCalledTimes(1)
    listeners[0](); listeners[0]()
    vi.advanceTimersByTime(250)
    expect(a.send).toHaveBeenCalledExactlyOnceWith(writingSkillsChangedChannel)
    expect(b.send).toHaveBeenCalledExactlyOnceWith(writingSkillsChangedChannel)
    observe.select('new-collection')
    expect(watchers[0].close).toHaveBeenCalledOnce()
    expect(fakeWatch).toHaveBeenCalledTimes(2)
    a.emit('destroyed')
    vi.advanceTimersByTime(250)
    expect(a.send).toHaveBeenCalledTimes(1)
    expect(b.send).toHaveBeenCalledTimes(2)
    listeners[1]()
    b.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: 'file:///app#studio?projectId=C' })
    vi.advanceTimersByTime(250)
    expect(b.send).toHaveBeenCalledTimes(2)
    expect(watchers[1].close).toHaveBeenCalledOnce()
  } finally { vi.restoreAllMocks(); vi.useRealTimers() }
})
