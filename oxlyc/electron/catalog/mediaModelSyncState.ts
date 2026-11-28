import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'

function attempts(root: string): Record<string, number> {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(root, 'model-sync-attempts.json'), 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch { return {} }
}
export function hasAttemptedModelSync(root: string, scope: string): boolean {
  return Object.hasOwn(attempts(root), scope)
}
/** Persist the first attempt, including failures: subsequent scans require the user's sync button. */
export function markModelSyncAttempt(root: string, scope: string) {
  const saved = attempts(root)
  if (Object.hasOwn(saved, scope)) return
  writeJsonFileAtomic(path.join(root, 'model-sync-attempts.json'), { ...saved, [scope]: Date.now() })
}
