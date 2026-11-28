import {
    PROJECT_RECORD_PREFIX,
    PROJECT_BACKUP_PREFIX,
    PROJECT_BACKUP_INDEX_PREFIX,
    canonicalProjectStorageKey,
    migrateProjectStorage,
    previousProjectStorageKeys,
    readProjectStorageValue,
    storageKeys,
} from './projectStorageNamespace';

export { PROJECT_INDEX_KEY, PROJECT_RECORD_PREFIX, PROJECT_BACKUP_PREFIX, PROJECT_BACKUP_INDEX_PREFIX } from './projectStorageNamespace';

const initializedStorage = new WeakSet<Storage>();

function getStorage(): Storage | null {
    if (typeof window === 'undefined') return null;
    const storage = window.localStorage;
    if (!initializedStorage.has(storage)) {
        migrateProjectStorage(storage);
        initializedStorage.add(storage);
    }
    return storage;
}

export function readJson(key: string): unknown {
    if (typeof window === "undefined") return null;
    try {
        const storage = getStorage();
        return JSON.parse((storage && readProjectStorageValue(storage, key)) || "null");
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
        for (const previous of previousProjectStorageKeys(storage, key)) storage.removeItem(previous);
        storage.removeItem(key);
    } catch {
        // ignore
    }
}

function evictOldBackups(): void {
    const storage = getStorage();
    if (!storage) return;
    const keys = storageKeys(storage).filter(key => canonicalProjectStorageKey(key).startsWith(PROJECT_BACKUP_PREFIX));
    for (const key of keys) storage.removeItem(key);
}

export function projectRecordKey(projectId: string): string {
    return `${PROJECT_RECORD_PREFIX}${projectId}`;
}

export function projectBackupKey(projectId: string): string {
    return `${PROJECT_BACKUP_PREFIX}${projectId}:latest`;
}

export function projectRevisionBackupKey(projectId: string, revision: number): string {
    return `${PROJECT_BACKUP_PREFIX}${projectId}:r${revision}`;
}

export function projectBackupIndexKey(projectId: string): string {
    return `${PROJECT_BACKUP_INDEX_PREFIX}${projectId}`;
}

export function readStorageKeys(): string[] {
    if (typeof window === "undefined") return [];
    const storage = getStorage();
    return storage ? [...new Set(storageKeys(storage).map(canonicalProjectStorageKey))] : [];
}
