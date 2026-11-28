import { describe, expect, it, vi } from 'vitest'
import { createCanvasImagePresentationQueue } from './canvasImagePresentation'

describe('image presentation budget', () => {
  it('deduplicates requests and yields between batches without losing jobs', () => {
    const frames: Array<() => void> = []
    const queue = createCanvasImagePresentationQueue(cb => frames.push(cb), () => 0)
    const jobs = Array.from({ length: 10 }, () => vi.fn())
    jobs.forEach(job => { queue.add(job); queue.add(job) })
    expect(frames).toHaveLength(1)
    frames.shift()!()
    expect(jobs.filter(job => job.mock.calls.length)).toHaveLength(4)
    queue.remove(jobs[9])
    while (frames.length) frames.shift()!()
    jobs.slice(0, 9).forEach(job => expect(job).toHaveBeenCalledOnce())
    expect(jobs[9]).not.toHaveBeenCalled()
  })
  it('yields when a single draw exhausts the time budget', () => {
    let time = 0
    const frames: Array<() => void> = []
    const queue = createCanvasImagePresentationQueue(cb => frames.push(cb), () => time)
    const expensive = vi.fn(() => { time += 4 })
    const next = vi.fn()
    queue.add(expensive); queue.add(next)
    frames.shift()!()
    expect(next).not.toHaveBeenCalled()
    frames.shift()!()
    expect(next).toHaveBeenCalledOnce()
  })
})
