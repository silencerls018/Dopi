import { invalidFilenameCharacter } from '../shared/textCharacters'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileStem } from '../assets/managedMedia'
import { desktopT } from '../i18n'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { extractProjectArchive } from '../projects/projectArchive'
import { migrateLegacyProjectFolder } from './legacyProjectMigration'
import { hasWorkspaceManifest } from './workspaceManifest'
import { resolveWorkspaceRelativePath, workspaceProjectFile } from './workspacePaths'
import { findRecentWorkspace, rememberWorkspace } from './workspaceRegistry'
import { readWorkspaceProject, type WorkspaceRepositoryDeps } from './workspaceRepository'
import { normalizeWorkspaceProjectRecord, type WorkspaceProjectRecordV2 } from './workspaceTypes'

export type ConfirmExistingProject = (rootPath: string) => Promise<boolean>

function readLegacyHeader(root: string): { id: string; name: string } | null {
  const file = resolveWorkspaceRelativePath(root, 'project.json')
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null
  try {
    const raw = readJsonFile(file) as Record<string, unknown> | null
    if (typeof raw?.id === 'string' && typeof raw.name === 'string' && ('payload' in raw || typeof raw.version === 'number')) {
      return { id: raw.id, name: raw.name }
    }
  } catch { /* A folder can contain an unrelated project.json. */ }
  return null
}

function hasProject(root: string) {
  return hasWorkspaceManifest(root) || Boolean(readLegacyHeader(root))
}

export function findExtractedProjectFolder(selected: string): string | null {
  if (hasProject(selected)) return selected
  if (!fs.existsSync(selected)) return null
  const entries = fs.readdirSync(selected, { withFileTypes: true })
    .filter(entry => !['.DS_Store', 'Thumbs.db', '__MACOSX'].includes(entry.name))
  if (entries.length !== 1 || !entries[0].isDirectory()) return null
  const child = resolveWorkspaceRelativePath(selected, entries[0].name)
  return hasProject(child) ? child : null
}

function readTransferHeader(root: string) {
  try {
    const header = hasWorkspaceManifest(root)
      ? normalizeWorkspaceProjectRecord(readJsonFile(workspaceProjectFile(root)))
      : readLegacyHeader(root)
    if (header && header.id.trim() === header.id && header.id && !invalidFilenameCharacter.test(header.id)
        && !/[. ]$/.test(header.id) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(header.id)) return header
  } catch { /* Surface a single readable format error. */ }
  throw new Error(desktopT('workspace.invalidPackage'))
}

function registerFolder(root: string, deps: WorkspaceRepositoryDeps, imported: boolean) {
  const file = workspaceProjectFile(root)
  if (!fs.existsSync(file) && !migrateLegacyProjectFolder(root, true)) throw new Error(desktopT('workspace.invalidPackage'))
  const raw = readJsonFile(file) as Record<string, unknown>
  // Keep sidecars, backups, embedded references and future manifest fields intact.
  const installed = { ...raw, lastKnownRootPath: root, ...(imported && raw.draft === true ? { draft: false } : {}) }
  const record = normalizeWorkspaceProjectRecord(installed)
  if (raw.lastKnownRootPath !== root || installed.draft !== raw.draft) writeJsonFileAtomic(file, installed)
  rememberWorkspace(deps.settingsRoot, record, imported
    ? { source: 'native', nativeRootPath: deps.defaultProjectsRoot }
    : { source: 'folder' }, { folderConflict: 'throw' })
  return record
}

function existingFolder(id: string, root: string, deps: WorkspaceRepositoryDeps): string | null {
  const entry = findRecentWorkspace(deps.settingsRoot, id)
  return entry && !entry.missing && path.relative(fs.realpathSync(entry.rootPath), fs.realpathSync(root)) !== ''
    ? entry.rootPath : null
}

async function chooseLocal(id: string, existing: string, deps: WorkspaceRepositoryDeps, confirm: ConfirmExistingProject) {
  if (!await confirm(existing)) return null
  const local = readWorkspaceProject(id, deps)
  if (!local || !local.lastKnownRootPath || path.relative(existing, local.lastKnownRootPath)) throw new Error(desktopT('workspace.projectUnavailable'))
  return local
}

export function openProjectFolder(root: string, deps: WorkspaceRepositoryDeps, confirm: ConfirmExistingProject) {
  const { id } = readTransferHeader(root)
  const existing = existingFolder(id, root, deps)
  return existing ? chooseLocal(id, existing, deps, confirm) : registerFolder(root, deps, false)
}

export async function importProjectArchive(zipPath: string, deps: WorkspaceRepositoryDeps, confirm: ConfirmExistingProject): Promise<WorkspaceProjectRecordV2 | null> {
  const parent = path.resolve(deps.defaultProjectsRoot)
  await fs.promises.mkdir(parent, { recursive: true })
  const stage = await fs.promises.mkdtemp(path.join(parent, '.dopi-import-'))
  let moved: string | undefined
  try {
    // A partially extracted manifest must never be visible to project discovery.
    const contents = path.join(stage, 'contents')
    await fs.promises.mkdir(contents)
    const root = await extractProjectArchive(zipPath, contents)
    const { id, name } = readTransferHeader(root)
    const existing = existingFolder(id, root, deps)
    if (existing) return await chooseLocal(id, existing, deps, confirm)
    const destination = path.join(parent, fileStem(name, 'DOPI') + '-' + crypto.randomUUID())
    fs.renameSync(root, destination)
    moved = destination
    const record = registerFolder(destination, deps, true)
    moved = undefined
    return record
  } finally {
    if (moved) await fs.promises.rm(moved, { recursive: true, force: true, maxRetries: 3 })
    await fs.promises.rm(stage, { recursive: true, force: true, maxRetries: 3 })
  }
}
