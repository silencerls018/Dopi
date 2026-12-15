import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { renameProject } from './projectRename'
import { findRecentWorkspace, recentWorkspacesPath } from '../workspace/workspaceRegistry'
import { createWorkspaceProject, readWorkspaceProject, resolveWorkspaceProjectDir, saveWorkspaceProject } from '../workspace/workspaceRepository'
import { workspaceProjectFile } from '../workspace/workspacePaths'
import { filmProjectAgentsContent } from '../workspace/projectAgents'
import { readWorkspaceManifestSummary } from '../workspace/workspaceManifest'

let temp: string, previous: string, deps: { settingsRoot: string; defaultProjectsRoot: string }
const id = 'project-rename-test'
const payload = { url: 'oxlyc-local://asset/project-rename-test/footage/take.mov', futureField: ['original'] }
beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-project-rename-'))
  previous = path.join(temp, 'Film')
  deps = { settingsRoot: path.join(temp, 'settings'), defaultProjectsRoot: path.join(temp, 'defaults') }
  createWorkspaceProject({ rootPath: previous, record: { id, name: 'Film', payload } }, deps)
  fs.mkdirSync(path.join(previous, 'footage'))
  fs.writeFileSync(path.join(previous, 'footage/take.mov'), 'asset')
})
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 }) })

it('moves the complete folder and updates title, cache and charter without changing project identity', async () => {
  const next = path.join(temp, '电影')
  const renamed = await renameProject(id, '电影', deps)
  expect(renamed).toMatchObject({ id, name: '电影', previousRootPath: previous, rootPath: next, revision: 1 })
  expect(renamed).not.toHaveProperty('payload')
  expect(fs.existsSync(previous)).toBe(false)
  expect(fs.readFileSync(path.join(next, 'footage/take.mov'), 'utf8')).toBe('asset')
  expect(readWorkspaceManifestSummary(next)).toMatchObject({ name: '电影', lastKnownRootPath: next })
  expect(readWorkspaceProject(id, deps)?.payload).toEqual(payload)
  expect(fs.readFileSync(path.join(next, 'AGENTS.md'), 'utf8')).toContain(filmProjectAgentsContent(next).trim())
  expect(resolveWorkspaceProjectDir(id, deps)).toBe(next)
})

it('restages an autosave made while the worker runs and ignores an old autosave title after rename', async () => {
  let edits = 0
  await renameProject(id, 'Film II', deps, { beforeMove: async () => {
    if (edits++ === 0) saveWorkspaceProject(id, { name: 'Film', payload: { edit: 1 } }, deps)
  } })
  expect(readWorkspaceProject(id, deps)).toMatchObject({ name: 'Film II', payload: { edit: 1 } })
  const next = saveWorkspaceProject(id, { name: 'Film', preserveProjectName: true, payload: { edit: 2 } }, deps)
  expect(next).toMatchObject({ name: 'Film II', payload: { edit: 2 } })
})

it('supports a case-only folder rename', async () => {
  const renamed = await renameProject(id, 'film', deps)
  expect(fs.readdirSync(temp)).toContain('film')
  expect(fs.readdirSync(temp)).not.toContain('Film')
  expect(resolveWorkspaceProjectDir(id, deps)).toBe(renamed.rootPath)
})

it('leaves the project in place when a name conflicts or a task owns the directory', async () => {
  fs.mkdirSync(path.join(temp, 'Taken'))
  for (const name of ['Taken', '../up', 'LPT1.txt', 'bad.', '']) {
    await expect(renameProject(id, name, deps)).rejects.toThrow()
  }
  await expect(renameProject(id, 'Busy', deps, { beforeMove: async () => { throw Error('active') } })).rejects.toThrow('active')
  expect(findRecentWorkspace(deps.settingsRoot, id)?.rootPath).toBe(previous)
  expect(readWorkspaceProject(id, deps)?.payload).toEqual(payload)
  expect(fs.readdirSync(path.join(temp, 'Taken'))).toEqual([])
})

it('rolls back the directory, board binding and original manifest if registry commit fails', async () => {
  const original = fs.readFileSync(workspaceProjectFile(previous))
  const renameSync = fs.renameSync
  const relocateBoard = vi.fn()
  const registry = recentWorkspacesPath(deps.settingsRoot)
  vi.spyOn(fs, 'renameSync').mockImplementation((source, target) => {
    if (target === registry) throw Error('registry unavailable')
    renameSync(source, target)
  })
  await expect(renameProject(id, 'Moved', deps, { relocateBoard })).rejects.toThrow('registry unavailable')
  expect(relocateBoard.mock.calls).toEqual([[id, previous, path.join(temp, 'Moved')], [id, path.join(temp, 'Moved'), previous]])
  expect(fs.existsSync(path.join(temp, 'Moved'))).toBe(false)
  expect(fs.readFileSync(workspaceProjectFile(previous))).toEqual(original)
  expect(findRecentWorkspace(deps.settingsRoot, id)?.rootPath).toBe(previous)
})
