import { describe, expect, it } from 'vitest'
import { collapsedAfterRailSelection, shouldDeferSidebarAutoHide } from './projectExplorerSidebarState'

describe('project explorer sidebar rail selection', () => {
  it('keeps auto-hide enabled when switching to the project library', () => {
    expect(collapsedAfterRailSelection(true, false)).toBe(true)
  })

  it('keeps a deliberately pinned sidebar open when switching sections', () => {
    expect(collapsedAfterRailSelection(false, false)).toBe(false)
  })

  it('returns a pinned sidebar to auto-hide when its active item is clicked again', () => {
    expect(collapsedAfterRailSelection(false, true)).toBe(true)
  })
})

describe('project explorer sidebar auto-hide guard', () => {
  it('ignores an IME-induced pointer leave while an editor is focused', () => {
    expect(shouldDeferSidebarAutoHide({ pointerInside: false, composing: false, editableFocused: true })).toBe(true)
  })

  it('stays open throughout composition even if focus briefly shifts to the native candidate window', () => {
    expect(shouldDeferSidebarAutoHide({ pointerInside: false, composing: true, editableFocused: false })).toBe(true)
  })

  it('allows auto-hide after pointer and text focus have both left', () => {
    expect(shouldDeferSidebarAutoHide({ pointerInside: false, composing: false, editableFocused: false })).toBe(false)
  })
})
