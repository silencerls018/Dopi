import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { createActiveProjectInitialization } from './activeProjectInitialization'

describe('project-open initialization', () => {
  it('does not repeat filesystem initialization for autosave notifications', () => {
    const sync = vi.fn(() => true)
    const notify = createActiveProjectInitialization(sync)
    notify(' A ')
    for (let i = 0; i < 100; i++) notify('A')
    expect(sync.mock.calls).toEqual([['A']])
  })
  it('initializes on real A/B/A switches and close/reopen', () => {
    const sync = vi.fn(() => true)
    const notify = createActiveProjectInitialization(sync)
    for (const id of ['', 'A', 'B', 'A', '', '', 'A']) notify(id)
    expect(sync.mock.calls).toEqual([['A'], ['B'], ['A'], ['A']])
  })
  it('retries reported failure without preventing subsequent initialization', () => {
    const sync = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
    const notify = createActiveProjectInitialization(sync)
    notify('A'); notify('A'); notify('A')
    expect(sync).toHaveBeenCalledTimes(2)
  })
  it('does not cache a thrown failure', () => {
    const sync = vi.fn().mockImplementationOnce(() => { throw Error('disk') }).mockReturnValue(true)
    const notify = createActiveProjectInitialization(sync)
    expect(() => notify('A')).toThrow('disk')
    notify('A'); notify('A')
    expect(sync).toHaveBeenCalledTimes(2)
  })
  it('shares pending async work and retries after an async failure', async () => {
    const sync = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const notify = createActiveProjectInitialization(sync)
    await Promise.all([notify('A'), notify('A')])
    expect(sync).toHaveBeenCalledTimes(1)
    await notify('A')
    await notify('A')
    expect(sync).toHaveBeenCalledTimes(2)
  })
  it('does not intercept explicit configuration refreshes', () => {
    const sync = vi.fn(() => true)
    const notify = createActiveProjectInitialization(sync)
    notify('A')
    sync('A') // settings refresh calls the synchronizer directly
    notify('A')
    expect(sync).toHaveBeenCalledTimes(2)
  })
  it('keeps production settings refresh and active identity notification outside the gate', () => {
    const source = readFileSync(new URL('./main.ts', import.meta.url), 'utf8')
    const identity = source.slice(source.indexOf('function setActiveCapabilityProject('), source.indexOf('function getActiveCapabilityPort('))
    expect(identity).toContain('capabilityCoreModule.setOpenProjectId(activeCapabilityProjectId)')
    expect(identity).toContain('rememberActiveProjectForTasks')
    expect(identity).toContain('initializeActiveProjectRoles(activeCapabilityProjectId)')
    const settings = source.slice(source.indexOf('function syncActiveRoleApiProfiles('), source.indexOf('let hermesApiRuntimeReloadTimer'))
    expect(settings).toContain('ensureAllRoleProfiles(projectId)')
    expect(settings).not.toContain('initializeActiveProjectRoles')
    expect(source).toMatch(/onCollaborationChanged: \(\) => \{\s*if \(!activeCapabilityProjectId \|\| !portableHermesPrepared\(\)\) return;\s*void ensureAllRoleProfiles\(activeCapabilityProjectId\)/)
  })
})
