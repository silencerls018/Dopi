import { getDesktopBridge } from '../../desktop/bridge'

export type RoleKnowledgeEntryView = {
  id: string
  roleId: string
  text: string
  pinned: boolean
  createdAt: string
  updatedAt: string
}

const isEntry = (value: unknown): value is RoleKnowledgeEntryView => {
  const entry = value as Partial<RoleKnowledgeEntryView>
  return Boolean(
    entry && typeof entry.id === 'string' && typeof entry.roleId === 'string' && typeof entry.text === 'string',
  )
}

const entriesOf = (result: { entries?: unknown[] } | undefined): RoleKnowledgeEntryView[] =>
  Array.isArray(result?.entries) ? result.entries.filter(isEntry) : []

export async function fetchRoleKnowledge(projectId: string, roleId: string): Promise<RoleKnowledgeEntryView[]> {
  const api = getDesktopBridge()?.roleKnowledge
  if (!projectId || !roleId || !api) return []
  try {
    return entriesOf(await api.get(projectId, roleId))
  } catch {
    return []
  }
}

export async function addRoleKnowledgeEntry(
  projectId: string,
  roleId: string,
  text: string,
): Promise<RoleKnowledgeEntryView[]> {
  const api = getDesktopBridge()?.roleKnowledge
  if (!projectId || !roleId || !api || !text.trim()) return []
  return entriesOf(await api.add(projectId, roleId, text.trim()))
}

export async function updateRoleKnowledgeEntry(
  projectId: string,
  roleId: string,
  entryId: string,
  patch: { text?: string; pinned?: boolean },
): Promise<RoleKnowledgeEntryView[]> {
  const api = getDesktopBridge()?.roleKnowledge
  if (!projectId || !roleId || !api) return []
  return entriesOf(await api.update(projectId, roleId, entryId, patch))
}

export async function removeRoleKnowledgeEntry(
  projectId: string,
  roleId: string,
  entryId: string,
): Promise<RoleKnowledgeEntryView[]> {
  const api = getDesktopBridge()?.roleKnowledge
  if (!projectId || !roleId || !api) return []
  return entriesOf(await api.remove(projectId, roleId, entryId))
}
