import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { zipSync } from 'fflate'
import { findExtractedProjectFolder, importProjectArchive, openProjectFolder } from './projectTransfer'
import { findRecentWorkspace, rememberWorkspace } from './workspaceRegistry'
import { readWorkspaceProject } from './workspaceRepository'

let temp: string, source: string, zip: string, deps: { defaultProjectsRoot: string; settingsRoot: string }
const id = 'project-transfer'
const url = 'oxlyc-local://asset/' + id + '/footage/shot.bin'
const manifest = { version: 2, id, name: '镜头包', updatedAt: 2, createdAt: 1, lastKnownRootPath: 'X:/studio',
  futureProperty: 'keep', payload: { media: url }, draft: true }
const confirm = vi.fn(async () => true)

function writeWorkspaceFixture() {
  const files = ['.oxlyc/project.json', '.oxlyc/project.backup.json', 'footage/shot.bin']
  fs.writeFileSync(zip, zipSync(Object.fromEntries(files.map(file => [file, fs.readFileSync(path.join(source, file))]))))
}
beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-transfer-test-'))
  source = path.join(temp, 'zip-source')
  zip = path.join(temp, '项目.zip')
  deps = { settingsRoot: path.join(temp, 'settings'), defaultProjectsRoot: path.join(temp, 'projects') }
  fs.mkdirSync(path.join(source, '.oxlyc'), { recursive: true })
  fs.writeFileSync(path.join(source, '.oxlyc/project.json'), JSON.stringify(manifest))
  fs.writeFileSync(path.join(source, '.oxlyc/project.backup.json'), 'original backup')
  fs.mkdirSync(path.join(source, 'footage'))
  fs.writeFileSync(path.join(source, 'footage/shot.bin'), Buffer.from([0, 254, 11]))
  confirm.mockClear()
})
afterEach(() => fs.rmSync(temp, { recursive: true, force: true }))

it('registers an editable copy under the recipient root, preserving project IDs, original backup and assets', async () => {
  writeWorkspaceFixture()
  const record = await importProjectArchive(zip, deps, confirm)
  const root = record!.lastKnownRootPath!
  expect(path.dirname(root)).toBe(deps.defaultProjectsRoot)
  expect(readWorkspaceProject(id, deps)).toMatchObject({ id, lastKnownRootPath: root, draft: false, payload: { media: url } })
  expect(JSON.parse(fs.readFileSync(path.join(root, '.oxlyc/project.json'), 'utf8')).futureProperty).toBe('keep')
  expect(fs.readFileSync(path.join(root, '.oxlyc/project.backup.json'), 'utf8')).toBe('original backup')
  expect(fs.readFileSync(path.join(root, 'footage/shot.bin'))).toEqual(Buffer.from([0,254,11]))
  expect(confirm).not.toHaveBeenCalled()
  await expect(importProjectArchive(zip, deps, async () => false)).resolves.toBeNull()
  await expect(importProjectArchive(zip, deps, confirm)).resolves.toMatchObject({ id, lastKnownRootPath: root })
  expect(confirm).toHaveBeenCalledWith(root)
  expect(fs.readdirSync(deps.defaultProjectsRoot)).toEqual([path.basename(root)])
})

it('opens a manually extracted wrapper and rebinds a moved project while preserving a live registration', async () => {
  const wrapper = path.join(temp, '解压目录')
  const nested = path.join(wrapper, '场次')
  fs.mkdirSync(path.join(nested, '.oxlyc'), { recursive: true })
  fs.copyFileSync(path.join(source, '.oxlyc/project.json'), path.join(nested, '.oxlyc/project.json'))
  expect(findExtractedProjectFolder(wrapper)).toBe(nested)
  await openProjectFolder(source, deps, confirm)
  await expect(openProjectFolder(nested, deps, async () => false)).resolves.toBeNull()
  rememberWorkspace(deps.settingsRoot, { ...manifest, version: 2, revision: 0, savedAt: 2, lastKnownRootPath: nested },
    { source: 'native', nativeRootPath: deps.defaultProjectsRoot }, { folderConflict: 'skip' })
  expect(findRecentWorkspace(deps.settingsRoot, id)?.rootPath).toBe(source)
  fs.renameSync(source, path.join(temp, 'old'))
  expect(await openProjectFolder(nested, deps, confirm)).toMatchObject({ id, lastKnownRootPath: nested })
  expect(findRecentWorkspace(deps.settingsRoot, id)?.rootPath).toBe(nested)
})

it('rejects a broken manifest instead of creating a blank project and clears partial imports', async () => {
  fs.writeFileSync(path.join(source, '.oxlyc/project.json'), '{}')
  writeWorkspaceFixture()
  await expect(importProjectArchive(zip, deps, confirm)).rejects.toThrow()
  expect(fs.readdirSync(deps.defaultProjectsRoot)).toEqual([])
  expect(findRecentWorkspace(deps.settingsRoot, id)).toBeNull()
})

it('rejects standalone folders and archives without changing the source or registering a project', async () => {
  const legacy = path.join(temp, 'legacy')
  fs.mkdirSync(legacy)
  fs.writeFileSync(path.join(legacy, 'project.json'), JSON.stringify({ version: 1, id, name: 'old', payload: { media: url } }))
  expect(() => findExtractedProjectFolder(legacy)).toThrow()
  expect(() => openProjectFolder(legacy, deps, confirm)).toThrow()
  fs.writeFileSync(zip, zipSync({ 'project.json': fs.readFileSync(path.join(legacy, 'project.json')) }))
  await expect(importProjectArchive(zip, deps, confirm)).rejects.toThrow()
  expect(fs.readdirSync(deps.defaultProjectsRoot)).toEqual([])
  expect(findRecentWorkspace(deps.settingsRoot, id)).toBeNull()
  expect(fs.readdirSync(legacy)).toEqual(['project.json'])
})
