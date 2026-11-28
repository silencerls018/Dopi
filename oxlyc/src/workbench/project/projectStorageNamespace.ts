export const PROJECT_INDEX_KEY = 'oxlyc-workbench-project-index-v1'
export const PROJECT_RECORD_PREFIX = 'oxlyc-workbench-project-v1:'
export const PROJECT_BACKUP_PREFIX = 'oxlyc-workbench-project-backup-v1:'
export const PROJECT_BACKUP_INDEX_PREFIX = 'oxlyc-workbench-project-backup-index-v1:'

// Recognize the previous storage format without depending on a product name.
const PREVIOUS_PROJECT_KEY = /^[a-z][a-z0-9-]*-open-workbench-(project-index-v1|project-v1:.+|project-backup-v1:.+|project-backup-index-v1:.+)$/

export function canonicalProjectStorageKey(key: string): string {
  const match = PREVIOUS_PROJECT_KEY.exec(key)
  return match ? `oxlyc-workbench-${match[1]}` : key
}

export function storageKeys(storage: Storage): string[] {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => key !== null)
}

export function previousProjectStorageKeys(storage: Storage, key: string): string[] {
  return storageKeys(storage).filter(candidate => candidate !== key && canonicalProjectStorageKey(candidate) === key)
}

export function migrateProjectStorage(storage: Storage): void {
  for (const sourceKey of storageKeys(storage)) {
    const targetKey = canonicalProjectStorageKey(sourceKey)
    if (targetKey === sourceKey) continue
    try {
      const source = storage.getItem(sourceKey)
      if (source === null) continue
      const target = storage.getItem(targetKey)
      // Preserve both versions on conflict; never overwrite an existing record.
      if (target !== null && target !== source) continue
      if (target === null) storage.setItem(targetKey, source)
      // A failed or interrupted copy must leave the original available.
      if (storage.getItem(targetKey) === source) storage.removeItem(sourceKey)
    } catch {
      // Reads continue to use the original key when storage is full/unavailable.
    }
  }
}

export function readProjectStorageValue(storage: Storage, key: string): string | null {
  const current = storage.getItem(key)
  if (current !== null) return current
  for (const previous of previousProjectStorageKeys(storage, key)) {
    const value = storage.getItem(previous)
    if (value !== null) return value
  }
  return null
}
