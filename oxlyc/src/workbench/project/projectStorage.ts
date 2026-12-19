export const PROJECT_INDEX_KEY = 'oxlyc-workbench-project-index-v1'
export const PROJECT_RECORD_PREFIX = 'oxlyc-workbench-project-v1:'
export const PROJECT_BACKUP_PREFIX = 'oxlyc-workbench-project-backup-v1:'
const PROJECT_BACKUP_INDEX_PREFIX = 'oxlyc-workbench-project-backup-index-v1:'

function storageKeys(storage: Storage): string[] {
  return Array.from({ length: storage.length }, (_, index) => storage.key(index))
    .filter((key): key is string => key !== null)
}

function getStorage(): Storage | null {
    return typeof window === 'undefined' ? null : window.localStorage;
}

export function readJson(key: string): unknown {
    if (typeof window === "undefined") return null;
    try {
        const storage = getStorage();
        return JSON.parse(storage?.getItem(key) || "null");
    } catch {
        return null;
    }
}

// v0.7.6: 之前 localStorage 配额耗尽时静默丢失 — 创作工具的高风险体验问题
// 现在驱逐 backup 重试失败后抛错，让调用方决定如何提示用户（通常会冒泡到 onSaveError → toast）
export class ProjectStorageQuotaError extends Error {
  readonly key: string;
  constructor(key: string, cause?: unknown) {
    super(`Local storage quota exceeded while saving "${key}"`);
    this.name = "ProjectStorageQuotaError";
    this.key = key;
    if (cause instanceof Error) this.stack = cause.stack;
  }
}

export function writeJson(key: string, value: unknown): void {
    const storage = getStorage();
    if (!storage) return;
    const serialized = JSON.stringify(value);
    try {
        storage.setItem(key, serialized);
    } catch (firstError) {
        // quota exceeded — evict oldest backups and retry once
        evictOldBackups();
        try {
            storage.setItem(key, serialized);
        } catch (retryError) {
            // 不再静默 — 上抛，让 persistence 层 onSaveError 走 toast 通知用户
            throw new ProjectStorageQuotaError(key, retryError);
        }
    }
}

export function removeStorageKey(key: string): void {
    if (typeof window === "undefined") return;
    try {
        const storage = getStorage();
        if (!storage) return;
        storage.removeItem(key);
    } catch {
        // ignore
    }
}

function evictOldBackups(): void {
    const storage = getStorage();
    if (!storage) return;
    const keys = storageKeys(storage).filter(key => key.startsWith(PROJECT_BACKUP_PREFIX));
    for (const key of keys) storage.removeItem(key);
}

export function projectRecordKey(projectId: string): string {
    return `${PROJECT_RECORD_PREFIX}${projectId}`;
}

export function projectBackupKey(projectId: string): string {
    return `${PROJECT_BACKUP_PREFIX}${projectId}:latest`;
}

// Strict reads keep damaged records distinct from absent ones during saves.
export function readStoredProject(id: string): Record<string, unknown> | null {
  const value = getStorage()?.getItem(projectRecordKey(id))
  if (value == null) return null
  const raw: unknown = JSON.parse(value)
  if (!raw || typeof raw !== 'object') throw new Error('Invalid project record: ' + id)
  return raw as Record<string, unknown>
}

export function projectBackupIndexKey(projectId: string): string {
    return `${PROJECT_BACKUP_INDEX_PREFIX}${projectId}`;
}

export function readStorageKeys(): string[] {
    if (typeof window === "undefined") return [];
    const storage = getStorage();
    return storage ? storageKeys(storage) : [];
}
