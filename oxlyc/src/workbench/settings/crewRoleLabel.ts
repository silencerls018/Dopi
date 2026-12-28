import type { TFunction } from 'i18next'
import { BUILTIN_ASSISTANT_ROLES } from '../ai/assistantRoles'

export function crewRoleLabel(role: { id: string; name: string }, t: TFunction): string {
  const key = BUILTIN_ASSISTANT_ROLES.find(item => item.id === role.id)?.nameKey
  // The desktop store returns Chinese names for built-ins. Leave user-assigned names intact.
  if (!key || (role.name && role.name !== t(key, { lng: 'zh-CN' }))) return role.name || role.id
  return t(key, { defaultValue: role.name || role.id })
}
