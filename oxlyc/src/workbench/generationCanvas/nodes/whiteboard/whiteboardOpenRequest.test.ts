import { describe, expect, it } from 'vitest'
import { consumeWhiteboardAutoOpen, hasWhiteboardAutoOpen, requestWhiteboardAutoOpen } from './whiteboardOpenRequest'

describe('whiteboard auto-open request', () => {
  it('is consumed once and never persists as project state', () => {
    requestWhiteboardAutoOpen('board-1')
    expect(hasWhiteboardAutoOpen('board-1')).toBe(true)
    expect(hasWhiteboardAutoOpen('board-1')).toBe(true)
    expect(consumeWhiteboardAutoOpen('board-1')).toBe(true)
    expect(hasWhiteboardAutoOpen('board-1')).toBe(false)
    expect(consumeWhiteboardAutoOpen('board-1')).toBe(false)
  })
})
