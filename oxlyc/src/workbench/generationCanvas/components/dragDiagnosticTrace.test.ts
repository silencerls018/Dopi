import { describe, expect, it } from 'vitest'
import { overlapsDrag } from './dragDiagnosticTrace'

describe('drag diagnostic interval matching', () => {
  it('includes a task that began before pointerdown and blocked it', () => {
    expect(overlapsDrag({ startTime: 50, duration: 100 }, 100, 200)).toBe(true)
  })
  it('excludes unrelated earlier and later work', () => {
    expect(overlapsDrag({ startTime: 10, duration: 20 }, 100, 200)).toBe(false)
    expect(overlapsDrag({ startTime: 220, duration: 60 }, 100, 200)).toBe(false)
  })
})
