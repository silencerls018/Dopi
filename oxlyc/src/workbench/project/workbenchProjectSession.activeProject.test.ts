import { afterEach, describe, expect, it, vi } from 'vitest'

const { getDesktopActiveProjectId } = vi.hoisted(() => ({
  getDesktopActiveProjectId: vi.fn(() => ''),
}))

vi.mock('../../desktop/activeProject', () => ({ getDesktopActiveProjectId }))

import {
  clearActiveWorkbenchProjectSaveTarget,
  getActiveWorkbenchProjectId,
  setActiveWorkbenchProjectSaveTarget,
} from './workbenchProjectSession'

describe('getActiveWorkbenchProjectId', () => {
  afterEach(() => {
    clearActiveWorkbenchProjectSaveTarget()
    getDesktopActiveProjectId.mockReset()
    getDesktopActiveProjectId.mockReturnValue('')
  })

  it('falls back to the synchronous canvas project while persistence is rebinding', () => {
    getDesktopActiveProjectId.mockReturnValue(' project-live ')
    expect(getActiveWorkbenchProjectId()).toBe('project-live')
  })

  it('prefers the bound persistence project when available', () => {
    getDesktopActiveProjectId.mockReturnValue('project-fallback')
    setActiveWorkbenchProjectSaveTarget({
      projectId: 'project-bound',
      projectName: '项目',
      canPersist: () => true,
      saveProject: vi.fn(),
      onSaved: vi.fn(),
    })
    expect(getActiveWorkbenchProjectId()).toBe('project-bound')
  })
})
