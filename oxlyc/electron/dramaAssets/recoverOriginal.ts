import { createHash, randomUUID } from 'node:crypto'
import { constants, lstatSync, realpathSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { linkOrCopyMedia } from '../assets/managedMedia'
import { contentTypeFromExtension, mediaKindFromExtension } from '../assets/mediaTypes'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { dramaAuxiliaryImageFiles } from '../shared/drama/auxiliaryImageFiles'
import type { DramaImageVersions } from '../shared/drama/imageVersions'
import { isDramaImageKey } from '../shared/drama/managedImageKey'
import { parseOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { dramaImageKey, maxDramaImageBytes, readDramaDocument, readVerifiedDramaImage, type DramaImageRef } from './libraryStore'

type RecordImages = DramaImageVersions<DramaImageRef> & Parameters<typeof dramaAuxiliaryImageFiles>[1]
type Recovery = 'restored' | 'available' | 'not-found'
const searchFolders = ['成果', '素材', '全剧资产原图', 'assets']
const skipFolders = new Set(['cache', 'previews', 'thumbnails', 'oxlyc-preview-cache', 'node_modules'])
const pending = new Map<string, Promise<Recovery>>()

function requireReference(root: string, projectId: string, key: string) {
  if (!lstatSync(path.join(root, '.oxlyc')).isDirectory()) throw new Error('项目数据目录不可用。')
  if (!lstatSync(path.join(root, '.oxlyc/drama-assets.json'), { throwIfNoEntry: false })?.isFile())
    throw new Error('请先恢复项目资产库，再找回原图。')
  const { document } = readDramaDocument(root, projectId, {
    readOnly: true,
    onBackup: () => { throw new Error('请先恢复项目资产库，再找回原图。') },
  })
  const records = Object.values((document?.generation ?? {}) as Record<string, RecordImages>)
  for (const record of records) {
    for (const image of [record.selected, record.provisional, ...(record.history ?? [])]) {
      if (image?.mediaKey !== key || image.projectId !== projectId) continue
      const target = parseOxlycLocalAssetUrl(image.url)
      if (target?.projectId === projectId && target.relativePath === key) return
    }
    if (dramaAuxiliaryImageFiles('', record).some(ref => ref.mediaKey === key && (!ref.projectId || ref.projectId === projectId))) return
  }
  throw new Error('这张图片已不在当前项目的资产库中。')
}

// Stream non-matches through one scratch buffer. Only a matching file is
// copied into memory, and those exact bytes must pass the library's format
// and digest check again before publication.
async function candidate(file: string, key: string, buffer: Buffer) {
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.nlink > 1 || !stat.size || stat.size > maxDramaImageBytes) return
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    const info = await handle.stat()
    if (!info.isFile() || info.ino !== stat.ino || info.dev !== stat.dev || info.size !== stat.size) return
    const digest = createHash('sha256')
    for (let offset = 0; offset < stat.size;) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, stat.size - offset), offset)
      if (!bytesRead) return
      if (!offset && sniffMediaContentType(buffer.subarray(0, Math.min(bytesRead, 1024))) !== contentTypeFromExtension(key)) return
      digest.update(buffer.subarray(0, bytesRead))
      offset += bytesRead
    }
    if (digest.digest('hex') !== path.parse(key).name) return
    const bytes = Buffer.allocUnsafe(stat.size)
    for (let offset = 0; offset < bytes.length;) {
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) return
      offset += bytesRead
    }
    if (dramaImageKey(bytes) === key) return bytes
  } finally {
    await handle.close()
  }
}

async function findOriginal(root: string, key: string) {
  const buffer = Buffer.allocUnsafe(256 * 1024)
  const dirs = searchFolders.map(folder => path.join(root, folder)).reverse()
  let unreadable = false
  const skip = (error: NodeJS.ErrnoException) => {
    if (error.code && ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return
    if (error.code !== 'EPERM' && error.code !== 'EACCES') throw error
    unreadable = true
  }
  while (dirs.length) {
    const dir = dirs.pop()!
    const stat = await fs.lstat(dir).catch(skip)
    if (!stat || !stat.isDirectory()) continue
    const resolved = await fs.realpath(dir).catch(skip)
    if (!resolved || path.relative(dir, resolved)) continue
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(skip)
    if (!entries) continue
    // A project nested in a media folder is its own workspace.
    if (entries.some(entry => ['.oxlyc', 'project.json'].includes(entry.name.toLowerCase()))) continue
    for (const entry of entries) {
      if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue
      const file = path.join(dir, entry.name)
      if (entry.isDirectory() && !skipFolders.has(entry.name.toLowerCase())) dirs.push(file)
      if (!entry.isFile() || (mediaKindFromExtension(entry.name) !== 'image' && !/\.bin$/i.test(entry.name))) continue
      const bytes = await candidate(file, key, buffer).catch(skip)
      if (bytes) return bytes
    }
  }
  if (unreadable) throw new Error('部分项目素材没有读取权限，暂未找到匹配原图。')
}

async function recover(root: string, projectId: string, key: string, currentRoot: () => string): Promise<Recovery> {
  const target = resolveWorkspaceRelativePath(root, key)
  const dir = path.dirname(target)
  function checkTarget() {
    if (realpathSync(currentRoot()) !== root) throw new Error('项目位置已变更，请重新找回原图。')
    requireReference(root, projectId, key)
    const folder = lstatSync(dir, { throwIfNoEntry: false })
    if (folder && !folder.isDirectory()) throw new Error('资产原图目录不可用。')
    return lstatSync(target, { throwIfNoEntry: false })
  }
  if (checkTarget()) {
    await readVerifiedDramaImage(root, key)
    return 'available'
  }
  const bytes = await findOriginal(root, key)
  if (checkTarget()) {
    await readVerifiedDramaImage(root, key)
    return 'available'
  }
  if (!bytes) return 'not-found'
  await fs.mkdir(dir, { recursive: true })
  const staged = path.join(dir, '.restore-' + randomUUID() + '.tmp')
  const handle = await fs.open(staged, 'wx')
  try {
    try { await handle.writeFile(bytes) } finally { await handle.close() }
    // A user may have changed projects, deleted this version, or supplied a
    // replacement while scanning. Never rename over an existing original.
    checkTarget()
    try {
      linkOrCopyMedia(staged, target)
      return 'restored'
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      await readVerifiedDramaImage(root, key)
      return 'available'
    }
  } finally { await fs.rm(staged, { force: true }) }
}

/** Explicit local recovery only. Never invoked by cache lookup or project load. */
export async function recoverDramaOriginal(projectId: string, key: string, currentRoot: () => string): Promise<Recovery> {
  if (typeof projectId !== 'string' || !projectId.trim() || !isDramaImageKey(key)) throw new Error('资产图片参数无效。')
  const location = currentRoot()
  if (/^[\\/]{2}/.test(location)) throw new Error('仅支持在本机项目中找回原图。')
  const root = realpathSync(location)
  const id = JSON.stringify([root, projectId, key])
  const active = pending.get(id)
  if (active) return active
  const job = recover(root, projectId, key, currentRoot)
  pending.set(id, job)
  try { return await job } finally { pending.delete(id) }
}
