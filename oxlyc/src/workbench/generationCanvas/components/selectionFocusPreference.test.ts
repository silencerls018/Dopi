import { afterEach, expect, it, vi } from 'vitest'
import {
  SELECTION_FOCUS_MODES, readSelectionFocusMode, setSelectionFocusMode,
} from './selectionFocusPreference'
import { connectionHighlightColorValue } from './connectionHighlightPreference'

afterEach(() => vi.unstubAllGlobals())

it('uses dots on first run or invalid storage and remembers each individual mode', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('window', { localStorage: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  } })
  expect(readSelectionFocusMode()).toBe('dots')
  values.set('oxlyc.selection-focus.v1', 'unknown')
  expect(readSelectionFocusMode()).toBe('dots')
  for (const mode of SELECTION_FOCUS_MODES) {
    setSelectionFocusMode(mode)
    expect(readSelectionFocusMode()).toBe(mode)
    expect(values.get('oxlyc.selection-focus.v1')).toBe(mode)
  }
  expect(values.size).toBe(1)
})

it('keeps the current choice in memory if local preference writes fail', () => {
  const setItem = vi.fn().mockImplementationOnce(() => { throw new Error('Quota exceeded') })
  vi.stubGlobal('window', { localStorage: { getItem: () => null, setItem } })
  setSelectionFocusMode('wire')
  expect(readSelectionFocusMode()).toBe('wire')
  setSelectionFocusMode('dots')
  expect(readSelectionFocusMode()).toBe('dots')
})

it('shows a visible link-only accent without overriding the chosen highlight color', () => {
  expect(connectionHighlightColorValue('default', true)).toBe(connectionHighlightColorValue('auroraTeal'))
  expect(connectionHighlightColorValue('iris', true)).toBe(connectionHighlightColorValue('iris'))
})
