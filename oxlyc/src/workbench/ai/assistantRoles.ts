export type AssistantRoleId = string
export type AssistantArea = 'creation' | 'generation'

export type AssistantRoleDefinition = {
  id: AssistantRoleId
  nameKey: string
  departmentKey: string
  descriptionKey: string
  avatarText: string
  name?: string
  department?: string
  description?: string
  builtIn?: boolean
}

export type AssistantIdentitySnapshot = {
  roleId: string
  name: string
  department: string
  avatarText?: string
}

export const DEFAULT_ASSISTANT_ROLE_ID: AssistantRoleId = 'director'

export const BUILTIN_ASSISTANT_ROLES: readonly AssistantRoleDefinition[] = [
  {
    id: 'director',
    nameKey: 'assistantRoles.director.name',
    departmentKey: 'assistantRoles.director.department',
    descriptionKey: 'assistantRoles.director.description',
    avatarText: '导',
    builtIn: true,
  },
  {
    id: 'screenwriter',
    nameKey: 'assistantRoles.screenwriter.name',
    departmentKey: 'assistantRoles.screenwriter.department',
    descriptionKey: 'assistantRoles.screenwriter.description',
    avatarText: '编',
    builtIn: true,
  },
  {
    id: 'cinematographer',
    nameKey: 'assistantRoles.cinematographer.name',
    departmentKey: 'assistantRoles.cinematographer.department',
    descriptionKey: 'assistantRoles.cinematographer.description',
    avatarText: '摄',
    builtIn: true,
  },
  {
    id: 'gaffer',
    nameKey: 'assistantRoles.gaffer.name',
    departmentKey: 'assistantRoles.gaffer.department',
    descriptionKey: 'assistantRoles.gaffer.description',
    avatarText: '灯',
    builtIn: true,
  },
  {
    id: 'art-director',
    nameKey: 'assistantRoles.artDirector.name',
    departmentKey: 'assistantRoles.artDirector.department',
    descriptionKey: 'assistantRoles.artDirector.description',
    avatarText: '美',
    builtIn: true,
  },
  {
    id: 'storyboard-artist',
    nameKey: 'assistantRoles.storyboardArtist.name',
    departmentKey: 'assistantRoles.storyboardArtist.department',
    descriptionKey: 'assistantRoles.storyboardArtist.description',
    avatarText: '镜',
    builtIn: true,
  },
] as const

/** 五个默认岗位 id（导演/编剧/摄影/灯光/美术），核心班底不可删除。 */
export const BUILTIN_ASSISTANT_ROLE_IDS: readonly string[] = BUILTIN_ASSISTANT_ROLES.map((role) => role.id)

let customAssistantRoles: AssistantRoleDefinition[] = []

export function setCustomAssistantRoles(roles: AssistantRoleDefinition[]): void {
  customAssistantRoles = roles.filter((role) => !BUILTIN_ASSISTANT_ROLES.some((item) => item.id === role.id))
}

/**
 * 兼容旧数据：5 个默认岗位永不可删，历史遗留的“已删除内置岗位”标记一律忽略，
 * 确保导演/编剧/摄影/灯光/美术始终出现在角色列表里。
 */
export function setDisabledBuiltinRoles(_roleIds: Iterable<string>): void {
  // no-op：默认岗位不可删除，旧标记不再生效。
}

export function listAssistantRoles(): readonly AssistantRoleDefinition[] {
  return [
    ...BUILTIN_ASSISTANT_ROLES,
    ...customAssistantRoles,
  ]
}

export function applyAssistantRoleProfiles(value: unknown): readonly AssistantRoleDefinition[] {
  const records = Array.isArray(value) ? value : []
  const custom = records.flatMap((item): AssistantRoleDefinition[] => {
    if (!item || typeof item !== 'object') return []
    const role = item as Record<string, unknown>
    if (role.builtIn || typeof role.id !== 'string' || typeof role.name !== 'string') return []
    return [{
      id: role.id,
      name: role.name,
      department: String(role.department || ''),
      description: String(role.description || ''),
      avatarText: String(role.avatarText || role.name).slice(0, 1),
      nameKey: '',
      departmentKey: '',
      descriptionKey: '',
      builtIn: false,
    }]
  })
  setCustomAssistantRoles(custom)
  return listAssistantRoles()
}

export function getAssistantRole(roleId: string): AssistantRoleDefinition {
  // 注意：这里不做“已删除”过滤，历史消息/会议记录仍能解析出被删除角色的定义。
  // 列表过滤交给 listAssistantRoles；当前选中的角色由 assistantRolePreference 归一化。
  return [...BUILTIN_ASSISTANT_ROLES, ...customAssistantRoles].find((role) => role.id === roleId) ?? BUILTIN_ASSISTANT_ROLES[0]
}

/** 仅当角色当前可用（未被项目删除）时返回其 id，否则回退到导演。 */
export function normalizeAvailableRoleId(roleId: string): AssistantRoleId {
  return listAssistantRoles().some((role) => role.id === roleId) ? roleId : DEFAULT_ASSISTANT_ROLE_ID
}

function sessionSegment(value: string, fallback: string): string {
  const normalized = value.trim() || fallback
  return encodeURIComponent(normalized).replace(/%/g, '_')
}

/** Stable Hermes conversation scope: project × area × role × visible thread. */
export function assistantSessionKey(input: {
  projectId?: string
  area: AssistantArea
  roleId: string
  threadId: string
}): string {
  return [
    'oxlyc',
    'workbench',
    sessionSegment(input.projectId || '', 'local'),
    input.area,
    sessionSegment(input.roleId, DEFAULT_ASSISTANT_ROLE_ID),
    sessionSegment(input.threadId, 'active'),
  ].join(':')
}
