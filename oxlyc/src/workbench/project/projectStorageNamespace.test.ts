import { afterEach, describe, expect, it, vi } from 'vitest'
import { migrateProjectStorage, PROJECT_RECORD_PREFIX } from './projectStorageNamespace'
import { readJson, readStorageKeys, removeStorageKey, writeJson, projectRecordKey, ProjectStorageQuotaError } from './projectStorage'

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(entries))
  return {
    get length() { return values.size },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: key => { values.delete(key) },
    clear: () => { values.clear() },
  }
}

const previous = 'legacycanvas-open-workbench-'
const current = 'oxlyc-workbench-'
afterEach(() => vi.unstubAllGlobals())

describe('project storage namespace migration', () => {
  it('moves records, indexes and revision backups without changing their contents', () => {
    const entries = {
      'project-index-v1': '[{"id":"a"},{"id":"b"}]',
      'project-v1:a': '{"id":"a","payload":{"text":"keep me"}}',
      'project-v1:b': '{"id":"b","payload":{}}',
      'project-backup-v1:a:latest': '{"revision":1}',
      'project-backup-v1:a:r1': '{"revision":1}',
      'project-backup-index-v1:a': '[1]',
    }
    const storage = memoryStorage(Object.fromEntries(Object.entries(entries).map(([key, value]) => [previous + key, value])))
    migrateProjectStorage(storage)
    for (const [key, value] of Object.entries(entries)) {
      expect(storage.getItem(current + key)).toBe(value)
      expect(storage.getItem(previous + key)).toBeNull()
    }
    migrateProjectStorage(storage)
    expect(storage.length).toBe(Object.keys(entries).length)
  })

  it('preserves unrelated settings and conflicting versions', () => {
    const storage = memoryStorage({
      'settings': 'keep',
      [previous + 'project-v1:a']: '{"revision":1}',
      [current + 'project-v1:a']: '{"revision":2}',
    })
    migrateProjectStorage(storage)
    expect(storage.length).toBe(3)
    expect(storage.getItem(previous + 'project-v1:a')).toBe('{"revision":1}')
    expect(storage.getItem(current + 'project-v1:a')).toBe('{"revision":2}')
    expect(storage.getItem('settings')).toBe('keep')
  })

  it('keeps original projects readable and discoverable when copying exceeds quota', () => {
    const storage = memoryStorage({ [previous + 'project-v1:a']: '{"id":"a"}' })
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    vi.stubGlobal('window', { localStorage: storage })
    expect(readJson(projectRecordKey('a'))).toEqual({ id: 'a' })
    expect(readStorageKeys()).toContain(PROJECT_RECORD_PREFIX + 'a')
    expect(storage.getItem(previous + 'project-v1:a')).toBe('{"id":"a"}')
    expect(() => writeJson(projectRecordKey('a'), { id: 'a', revision: 2 })).toThrow(ProjectStorageQuotaError)
    expect(readJson(projectRecordKey('a'))).toEqual({ id: 'a' })
  })

  it('retries an interrupted migration without losing either project', () => {
    const storage = memoryStorage({
      [previous + 'project-v1:a']: '{"id":"a"}',
      [previous + 'project-v1:b']: '{"id":"b"}',
    })
    const remove = vi.spyOn(storage, 'removeItem').mockImplementationOnce(() => { throw new Error('interrupted') })
    migrateProjectStorage(storage)
    remove.mockRestore()
    migrateProjectStorage(storage)
    expect(storage.length).toBe(2)
    expect(storage.getItem(projectRecordKey('a'))).toBe('{"id":"a"}')
    expect(storage.getItem(projectRecordKey('b'))).toBe('{"id":"b"}')
  })

  it('does not erase an original when the destination cannot be read back', () => {
    const storage = memoryStorage({ [previous + 'project-v1:a']: '{"id":"a"}' })
    vi.spyOn(storage, 'setItem').mockImplementation(() => {})
    migrateProjectStorage(storage)
    expect(storage.getItem(previous + 'project-v1:a')).toBe('{"id":"a"}')
  })

  it('explicit deletion removes both namespaces so a deleted project cannot reappear', () => {
    const storage = memoryStorage({
      [previous + 'project-v1:a']: '{"revision":1}',
      [current + 'project-v1:a']: '{"revision":2}',
      [previous + 'project-v1:b']: '{"id":"b"}',
    })
    vi.stubGlobal('window', { localStorage: storage })
    removeStorageKey(projectRecordKey('a'))
    expect(readJson(projectRecordKey('a'))).toBeNull()
    expect(readJson(projectRecordKey('b'))).toEqual({ id: 'b' })
  })
})
