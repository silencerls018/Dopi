import { invalidFilenameCharacter } from '../shared/textCharacters'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import { ensureFilmProjectAgentsFile } from '../workspace/projectAgents'
import { assessWorkspaceFolderSafety } from '../workspace/workspaceIpc'
import { resolveWorkspaceRelativePath, workspaceProjectFile } from '../workspace/workspacePaths'
import { findRecentWorkspace, relocateRecentWorkspace } from '../workspace/workspaceRegistry'
import { readWorkspaceSummary, renameWorkspaceSummary } from '../workspace/workspaceSummary'
import { ProjectFolderBusy, withProjectFolderMove } from './projectResetGuard'
import type { WorkspaceRepositoryDeps } from '../workspace/workspaceRepository'

type ManifestChange = { revision: number; updatedAt: number; savedAt: number }
type RenameResult = ManifestChange & { id: string; name: string; previousRootPath: string; rootPath: string }

// Large canvas snapshots can take hundreds of milliseconds to parse and serialize.
// Only the small receipt crosses the thread boundary. The original stays live for autosave.
const stageSource = `
  const fs = require('node:fs')
  const { parentPort, workerData } = require('node:worker_threads')
  const { source, staged, id, name, rootPath } = workerData
  const record = JSON.parse(fs.readFileSync(source, 'utf8'))
  if (record.id !== id) throw Error('项目标识已变化，请重新打开项目')
  const now = Date.now()
  const fields = { updatedAt: now, savedAt: now, revision: (record.revision || 0) + 1 }
  Object.assign(record, fields, { name, lastKnownRootPath: rootPath })
  delete record.draft
  const fd = fs.openSync(staged, 'wx', fs.statSync(source).mode)
  try {
    fs.writeFileSync(fd, JSON.stringify(record, null, 2) + '\\n')
    fs.fsyncSync(fd)
  } finally { fs.closeSync(fd) }
  parentPort.postMessage(fields)
`

function stageManifest(source: string, staged: string, id: string, name: string, rootPath: string): Promise<ManifestChange> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(stageSource, { eval: true, workerData: { source, staged, id, name, rootPath } })
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', code => { if (code) reject(new Error('项目改名准备失败，请重试')) })
  })
}

function signature(file: string) {
  const stat = fs.statSync(file, { bigint: true })
  return [stat.dev, stat.ino, stat.size, stat.ctimeNs, stat.mtimeNs].join(':')
}

function verifyDestination(previous: string, next: string) {
  const target = fs.lstatSync(next, { throwIfNoEntry: false })
  if (!target) return
  const sameFolder = previous.toLowerCase() === next.toLowerCase()
    && fs.realpathSync.native(previous) === fs.realpathSync.native(next)
  if (!sameFolder) throw new Error('已有同名文件或文件夹，请换一个名字')
}

/** Directory and manifest switches happen within one main-process turn, with rollback on failure. */
export async function renameProject(id: string, rawName: string, deps: WorkspaceRepositoryDeps, hooks: {
  beforeMove?: (projectId: string, root: string) => Promise<void>
  checkActivity?: (projectId: string, root: string) => void
  relocateBoard?: (id: string, previous: string, next: string) => void
  afterMove?: (result: RenameResult) => void
} = {}): Promise<RenameResult> {
  const name = typeof rawName === 'string' ? rawName.trim() : ''
  if (!name || invalidFilenameCharacter.test(name) || /[. ]$/.test(name)
    || /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\.|$)/i.test(name)
    || Buffer.byteLength(name) > 255) throw new Error('请输入有效的项目文件夹名称')
  const entry = findRecentWorkspace(deps.settingsRoot, id)
  if (!entry || entry.missing) throw new Error('找不到项目文件夹，请重新打开项目')
  const previous = path.resolve(entry.rootPath)
  const sourceStat = fs.lstatSync(previous)
  if (!sourceStat.isDirectory() || !assessWorkspaceFolderSafety(fs.realpathSync(previous)).ok) throw new Error('此目录不能改名')
  const next = path.resolve(path.dirname(previous), name)
  if (!assessWorkspaceFolderSafety(next).ok || path.dirname(next) !== path.dirname(previous)) throw new Error('此目录不能作为项目目录')
  verifyDestination(previous, next)
  hooks.checkActivity?.(id, previous)
  const workspaceFile = workspaceProjectFile(previous)
  const source = fs.existsSync(workspaceFile) ? workspaceFile : resolveWorkspaceRelativePath(previous, 'project.json')
  const relative = path.relative(previous, source)
  const movedSource = path.join(next, relative)
  for (let attempt = 0; attempt < 4; attempt++) {
    const nonce = randomUUID()
    const staged = path.join(path.dirname(previous), '.dopi-rename-' + nonce + '.tmp')
    const original = movedSource + '.' + nonce + '.previous'
    const stamp = signature(source)
    const cached = source === workspaceFile ? readWorkspaceSummary(previous, () => null) : null
    let moved = false, backedUp = false, boardMoved = false, committed = false
    const rollback = () => {
      if (backedUp) fs.renameSync(original, movedSource)
      if (moved) fs.renameSync(next, previous)
      if (boardMoved) hooks.relocateBoard?.(id, next, previous)
    }
    try {
      const fields = await stageManifest(source, staged, id, name, next)
      const switched = await withProjectFolderMove(id, async () => {
        hooks.checkActivity?.(id, previous)
        if (signature(source) !== stamp) return
        if (previous !== next) await hooks.beforeMove?.(id, previous)
        if (signature(source) !== stamp) return
        await relocateRecentWorkspace(deps.settingsRoot, id, previous, next, name, () => {
          hooks.checkActivity?.(id, previous)
          verifyDestination(previous, next)
          if (signature(source) !== stamp) throw new ProjectFolderBusy('项目正在保存')
          try {
            if (previous !== next) { fs.renameSync(previous, next); moved = true }
            fs.renameSync(movedSource, original)
            backedUp = true
            fs.renameSync(staged, movedSource)
            if (moved && hooks.relocateBoard) { hooks.relocateBoard(id, previous, next); boardMoved = true }
          } catch (error) { rollback(); throw error }
        }, rollback)
        committed = true
        if (cached) renameWorkspaceSummary(next, cached, { ...fields, name })
        ensureFilmProjectAgentsFile(next)
        const result = { id, name, rootPath: next, previousRootPath: previous, ...fields }
        if (moved) hooks.afterMove?.(result)
        return result
      })
      if (switched) return switched
    } catch (error) {
      if (['EBUSY', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code || '')) {
        throw new Error('项目文件夹正在使用或没有写入权限，请稍后重试', { cause: error })
      }
      throw error
    } finally {
      // Never discard the rollback copy if restoring a moved file itself failed.
      await fs.promises.rm(committed ? original : staged, { force: true }).catch(() => {})
    }
  }
  throw new ProjectFolderBusy('项目正在保存')
}
