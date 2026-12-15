import { describe, expect, it } from 'vitest'
import {
  BUILTIN_ASSISTANT_ROLES,
  DEFAULT_ASSISTANT_ROLE_ID,
  applyAssistantRoleProfiles,
  assistantSessionKey,
  getAssistantRole,
  listAssistantRoles,
  setCustomAssistantRoles,
} from './assistantRoles'

describe('assistant roles', () => {
  it('keeps the core crew roles as UI and routing metadata only', () => {
    expect(BUILTIN_ASSISTANT_ROLES.map((role) => role.id)).toEqual(['director', 'screenwriter', 'cinematographer', 'gaffer', 'art-director', 'storyboard-artist'])
    for (const role of BUILTIN_ASSISTANT_ROLES) {
      expect(role).not.toHaveProperty('instructions')
      expect(role.nameKey).toBeTruthy()
      expect(role.departmentKey).toBeTruthy()
      expect(role.descriptionKey).toBeTruthy()
    }
  })

  it('keeps every current crew role available when older data marks built-ins as disabled', () => {
    setCustomAssistantRoles([])
    const ids = BUILTIN_ASSISTANT_ROLES.map(role => role.id)
    const records = BUILTIN_ASSISTANT_ROLES.map(role => ({ ...role, disabled: true }))
    expect(applyAssistantRoleProfiles(records).map(role => role.id)).toEqual(ids)
    expect(listAssistantRoles().every(role => role.builtIn)).toBe(true)
  })

  it('falls back to the director for an unknown persisted role', () => {
    expect(getAssistantRole('removed-role').id).toBe(DEFAULT_ASSISTANT_ROLE_ID)
  })

  it('normalizes custom desktop profiles in one shared path', () => {
    const roles = applyAssistantRoleProfiles([
      { id: 'director', name: '导演', builtIn: true },
      { id: 'custom-role', name: '剪辑顾问', department: '后期', description: '节奏检查' },
      { id: 42, name: 'invalid' },
    ])
    expect(roles.find((role) => role.id === 'custom-role')).toMatchObject({
      name: '剪辑顾问',
      department: '后期',
      description: '节奏检查',
      avatarText: '剪',
      builtIn: false,
    })
    expect(roles.filter((role) => role.id === 'director')).toHaveLength(1)
  })

  it('isolates sessions by project, area, role, and visible thread', () => {
    const base = { projectId: 'project-1', area: 'creation' as const, threadId: 'thread-1' }
    const director = assistantSessionKey({ ...base, roleId: 'director' })
    const cinematographer = assistantSessionKey({ ...base, roleId: 'cinematographer' })
    expect(director).toBe('oxlyc:workbench:project-1:creation:director:thread-1')
    expect(cinematographer).not.toBe(director)
    expect(assistantSessionKey({ ...base, area: 'generation', roleId: 'director' })).not.toBe(director)
    expect(assistantSessionKey({ ...base, threadId: 'thread-2', roleId: 'director' })).not.toBe(director)
  })

  it('escapes separators instead of allowing ambiguous session keys', () => {
    expect(
      assistantSessionKey({
        projectId: 'project:one',
        area: 'creation',
        roleId: 'director',
        threadId: 'thread/one',
      }),
    ).toBe('oxlyc:workbench:project_3Aone:creation:director:thread_2Fone')
  })
})
