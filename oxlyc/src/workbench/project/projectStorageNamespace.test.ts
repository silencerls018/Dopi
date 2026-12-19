import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLocalProject, deleteLocalProject, listLocalProjects, readLocalProject, renameLocalProject, saveLocalProject, saveLocalProjectRecordAsync } from './projectRepository'
import { createDefaultWorkbenchProjectPayload } from './projectRecordSchema'
import { projectBackupKey, readJson, readStorageKeys, removeStorageKey, writeJson, projectRecordKey, ProjectStorageQuotaError } from './projectStorage'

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

describe('current project storage', () => {
  it('ignores older keys and leaves them intact, including after removal', () => {
    const legacy = previous + 'project-v1:a'
    const storage = memoryStorage({ [legacy]: '{"revision":1}' })
    vi.stubGlobal('window', { localStorage: storage })
    const key = projectRecordKey('a')
    expect(readJson(key)).toBeNull()
    expect(readStorageKeys()).not.toContain(key)
    writeJson(key, { revision: 2 })
    expect(readJson(current + 'project-v1:a')).toEqual({ revision: 2 })
    removeStorageKey(key)
    expect(readJson(key)).toBeNull()
    expect(storage.getItem(legacy)).toBe('{"revision":1}')
  })

  it('uses a single backup for normal saves, renames and scene updates without scanning unrelated projects', async () => {
    const storage = memoryStorage()
    vi.stubGlobal('window', { localStorage: storage })
    const original = createLocalProject('test')
    const other = createLocalProject('other')
    const { id } = original
    const get = vi.spyOn(storage, 'getItem')
    const saved = saveLocalProject(id, original.payload, 'saved')
    expect(get).not.toHaveBeenCalledWith(projectRecordKey(other.id))
    expect(readJson(projectBackupKey(id))).toMatchObject({ revision: 0, name: original.name })
    const renamed = renameLocalProject(id, 'renamed')!
    expect(readJson(projectBackupKey(id))).toMatchObject({ revision: saved.revision, name: 'saved' })
    await saveLocalProjectRecordAsync(renamed)
    expect(readJson(projectBackupKey(id))).toMatchObject({ revision: renamed.revision, name: 'renamed' })
    expect(readStorageKeys().filter(key => key.includes('project-backup'))).toEqual([projectBackupKey(id)])
    expect(readLocalProject(id)).toMatchObject({ name: 'renamed', revision: 3 })
    await deleteLocalProject(id)
    expect(listLocalProjects().map(item => item.id)).toEqual([other.id])
    expect(readJson(projectBackupKey(id))).toBeNull()
  })

  it.each(['{bad', 'null', '{"id":"a","version":3}', '{"id":"other","version":1}'])('leaves unsupported or damaged records untouched: %s', raw => {
    const storage = memoryStorage({ [projectRecordKey('a')]: raw })
    vi.stubGlobal('window', { localStorage: storage })
    expect(listLocalProjects()).toEqual([])
    expect(() => saveLocalProject('a', createDefaultWorkbenchProjectPayload())).toThrow()
    expect(storage.getItem(projectRecordKey('a'))).toBe(raw)
    expect(storage.getItem(projectBackupKey('a'))).toBeNull()
  })

  it('reports quota failures and preserves the current record and unrelated backups', () => {
    const backup = previous + 'project-backup-v1:a:latest'
    const storage = memoryStorage({ [backup]: 'keep', [projectRecordKey('a')]: '{"revision":3}' })
    vi.stubGlobal('window', { localStorage: storage })
    vi.spyOn(storage, 'setItem').mockImplementation(() => { throw new Error('quota') })
    expect(() => writeJson(projectRecordKey('a'), { revision: 4 })).toThrow(ProjectStorageQuotaError)
    expect(readJson(projectRecordKey('a'))).toEqual({ revision: 3 })
    expect(storage.getItem(backup)).toBe('keep')
  })
})
