import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCanvasReplyPublisher } from './canvasReplyPublisher'

describe('canvas reply publication', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('shows the first delta immediately and keeps the latest text during a continuous stream', () => {
    const visible: string[] = []
    let content = '画'
    const reply = createCanvasReplyPublisher(() => visible.push(content))
    reply.schedule()
    expect(visible).toEqual(['画'])
    for (let i = 1; i <= 39; i++) {
      vi.advanceTimersByTime(1)
      content += '布'
      reply.schedule()
    }
    expect(visible).toEqual(['画'])
    vi.advanceTimersByTime(1)
    expect(visible).toEqual(['画', content])
    content += '。'
    reply.schedule()
    vi.advanceTimersByTime(40)
    expect(visible).toEqual(['画', '画' + '布'.repeat(39), content])
  })

  it('flushes only pending text and prevents it from crossing a reply boundary', () => {
    const visible: string[] = []
    let text = '旧'
    const reply = createCanvasReplyPublisher(() => visible.push(text))
    reply.flush()
    reply.schedule()
    vi.advanceTimersByTime(10)
    text = '旧回复'
    reply.schedule()
    reply.flush()
    reply.flush()
    expect(visible).toEqual(['旧', '旧回复'])
    text = '新回复'
    reply.schedule()
    vi.advanceTimersByTime(30)
    expect(visible).toHaveLength(2)
    vi.advanceTimersByTime(10)
    expect(visible).toEqual(['旧', '旧回复', '新回复'])
  })

  it('catches up immediately if a background window delayed its timer', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    const publish = vi.fn()
    const reply = createCanvasReplyPublisher(publish)
    reply.schedule()
    reply.schedule()
    now.mockReturnValue(500)
    reply.schedule()
    expect(publish).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(500)
    expect(publish).toHaveBeenCalledTimes(2)
  })

  it('discards queued and late updates after a final result without affecting concurrent turns', () => {
    const first = vi.fn(), second = vi.fn()
    const a = createCanvasReplyPublisher(first), b = createCanvasReplyPublisher(second)
    a.schedule()
    b.schedule()
    a.schedule()
    b.schedule()
    a.dispose()
    a.flush()
    vi.advanceTimersByTime(50)
    a.schedule()
    a.dispose()
    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })
})
