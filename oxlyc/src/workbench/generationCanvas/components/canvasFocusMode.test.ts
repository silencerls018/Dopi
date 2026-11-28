import { afterEach, describe, expect, it, vi } from 'vitest'
import { isCanvasFocusShortcut, isCanvasFocusShortcutTarget } from './canvasFocusMode'

class FakeHTMLElement {
  constructor(private readonly editable: boolean) {}

  closest(): FakeHTMLElement | null {
    return this.editable ? this : null
  }
}

function keyEvent(overrides: Partial<KeyboardEvent> = {}): KeyboardEvent {
  return {
    key: 'Tab',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    target: null,
    ...overrides,
  } as KeyboardEvent
}

describe('canvas focus shortcut', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('accepts only an unmodified Tab outside editable controls', () => {
    expect(isCanvasFocusShortcut(keyEvent())).toBe(true)
    expect(isCanvasFocusShortcut(keyEvent({ shiftKey: true }))).toBe(false)
    expect(isCanvasFocusShortcut(keyEvent({ ctrlKey: true }))).toBe(false)
    expect(isCanvasFocusShortcut(keyEvent({ altKey: true }))).toBe(false)
    expect(isCanvasFocusShortcut(keyEvent({ key: 'Escape' }))).toBe(false)
  })

  it('preserves Tab inside text fields, editable content and dialogs', () => {
    vi.stubGlobal('HTMLElement', FakeHTMLElement)
    const editable = new FakeHTMLElement(true) as unknown as EventTarget
    const canvas = new FakeHTMLElement(false) as unknown as EventTarget

    expect(isCanvasFocusShortcutTarget(editable)).toBe(true)
    expect(isCanvasFocusShortcut(keyEvent({ target: editable }))).toBe(false)
    expect(isCanvasFocusShortcutTarget(canvas)).toBe(false)
    expect(isCanvasFocusShortcut(keyEvent({ target: canvas }))).toBe(true)
  })
})
