import { getDesktopBridge } from '../../desktop/bridge'
import { getAssistantModelPref, readRolePrefs } from './assistantModelPref'

const migrations = new Map<string, Promise<boolean>>()

/** Move hidden legacy localStorage choices into the visible, persisted API settings. */
export function migrateTextApiPreferences(projectId: string): Promise<boolean> {
  const migrate = getDesktopBridge()?.roleProfiles?.migrateTextApis
  if (!migrate) return Promise.resolve(false) // Older bridge during a rolling UI update.
  const existing = migrations.get(projectId)
  if (existing) return existing
  const pending = migrate({ projectId, general: getAssistantModelPref(), roles: readRolePrefs() })
    .then(result => { if (!result.ok) throw new Error('文本 API 偏好迁移失败'); return true })
    .catch(error => { migrations.delete(projectId); throw error })
  migrations.set(projectId, pending)
  return pending
}
