import { describe, expect, it } from 'vitest'
import { collapsedAfterRailSelection, shouldDeferSidebarAutoHide, shouldMountAssetBrowser } from './projectExplorerSidebarState'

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

describe('project explorer asset browser lifetime', () => {
  const initial = { projectId: 'a', openedProjectId: null, panelVisible: false, assetTabActive: true }

  it('skips the collapsed default asset tab and other visible tabs before first use', () => {
    expect(shouldMountAssetBrowser(initial)).toBe(false)
    expect(shouldMountAssetBrowser({ ...initial, panelVisible: true, assetTabActive: false })).toBe(false)
    expect(shouldMountAssetBrowser({ ...initial, projectId: null })).toBe(false)
  })

  it('mounts on the first visible frame including a drag preview and stays mounted after closing', () => {
    expect(shouldMountAssetBrowser({ ...initial, panelVisible: true })).toBe(true)
    const opened = { ...initial, openedProjectId: 'a' }
    expect(shouldMountAssetBrowser(opened)).toBe(true)
    expect(shouldMountAssetBrowser({ ...opened, panelVisible: true, assetTabActive: false })).toBe(true)
  })

  it('only opens the next project immediately when its asset tab is visible', () => {
    const switched = { ...initial, projectId: 'b', openedProjectId: 'a' }
    expect(shouldMountAssetBrowser(switched)).toBe(false)
    expect(shouldMountAssetBrowser({ ...switched, panelVisible: true })).toBe(true)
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
