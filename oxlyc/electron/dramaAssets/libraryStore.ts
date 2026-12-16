import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { localAssetUrl } from '../assets/assetPaths'
import { sniffMediaContentType } from '../assets/sniffMediaContentType'
import { writeJsonFileAtomic } from '../jsonFile'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { isDramaImageKey } from '../shared/drama/managedImageKey'

const documentPath = '.oxlyc/drama-assets.json'
const backupPath = '.oxlyc/drama-assets.backup.json'
export function dramaDocumentFiles(root: string) {
  return [resolveWorkspaceRelativePath(root, documentPath), resolveWorkspaceRelativePath(root, backupPath)] as const
}

export const maxDramaImageBytes = 64 * 1024 * 1024
const imageExtensions: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
  'image/avif': 'avif', 'image/bmp': 'bmp',
}

export type DramaDocumentSnapshot = { revision: number; document: Record<string, unknown> | null }
export type DramaSaveReply = { ok: true; revision: number } | { ok: false; revision: number }
export type DramaImageRef = { projectId: string; mediaKey: string; url: string; name: string }

function isDocument(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function loadExisting(file: string, projectId: string): DramaDocumentSnapshot {
  const saved: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
  if (!isDocument(saved) || saved.version !== 1 || saved.projectId !== projectId ||
      !Number.isSafeInteger(saved.revision) || Number(saved.revision) < 1 || !isDocument(saved.document)) {
    throw new Error('项目剧集资产库格式错误或项目不匹配')
  }
  return { revision: Number(saved.revision), document: saved.document }
}

export function readDramaDocument(root: string, projectId: string, options: { readOnly?: boolean; onBackup?: () => void } = {}): DramaDocumentSnapshot {
  const [file, backup] = dramaDocumentFiles(root)
  if (!fs.existsSync(file) && !fs.existsSync(backup)) return { revision: 0, document: null }
  try {
    return loadExisting(file, projectId)
  } catch (error) {
    // Never initialize over an unreadable document. Recover only a verified, same-project backup.
    if (!fs.existsSync(backup)) throw error
    const recovered = loadExisting(backup, projectId)
    options.onBackup?.()
    if (options.readOnly) return recovered
    if (fs.existsSync(file)) {
      fs.copyFileSync(file, resolveWorkspaceRelativePath(root, '.oxlyc/drama-assets.corrupt-' + randomUUID() + '.json'))
    }
    writeJsonFileAtomic(file, { version: 1, projectId, ...recovered })
    return recovered
  }
}

// Main is the sole writer. Keep read/compare/replace synchronous so concurrent IPC calls cannot interleave.
export function writeDramaDocument(root: string, projectId: string, expectedRevision: number, document: unknown): DramaSaveReply {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || !isDocument(document)) {
    throw new Error('资产库保存参数错误')
  }
  const current = readDramaDocument(root, projectId)
  if (current.revision !== expectedRevision) return { ok: false, revision: current.revision }
  if (current.document !== null) {
    writeJsonFileAtomic(resolveWorkspaceRelativePath(root, backupPath), { version: 1, projectId, ...current })
  }
  const revision = current.revision + 1
  writeJsonFileAtomic(resolveWorkspaceRelativePath(root, documentPath), { version: 1, projectId, revision, document })
  return { ok: true, revision }
}

export function dramaImageKey(bytes: Uint8Array): string {
  if (bytes.byteLength > maxDramaImageBytes) throw new Error('单张资产图片不能超过 64 MB')
  const type = sniffMediaContentType(bytes.subarray(0, 1024))
  const ext = type && imageExtensions[type]
  if (!ext) throw new Error('请选择 PNG、JPEG、WebP、GIF、AVIF 或 BMP 图片')
  const hash = createHash('sha256').update(bytes).digest('hex')
  return '.oxlyc/drama-media/' + hash + '.' + ext
}

export async function readVerifiedDramaImage(root: string, key: string, signal?: AbortSignal): Promise<Buffer> {
  if (!isDramaImageKey(key)) throw new Error('不是全剧资产库的原图。')
  const file = resolveWorkspaceRelativePath(root, key)
  const stat = await fs.promises.lstat(file)
  if (!stat.isFile() || stat.size > maxDramaImageBytes) throw new Error('资产原图无效或超过大小上限。')
  const bytes = await fs.promises.readFile(file, { signal })
  if (dramaImageKey(bytes) !== key) throw new Error('资产原图内容已变更。')
  return bytes
}

export function saveDramaImage(root: string, projectId: string, name: string, bytes: Buffer): DramaImageRef {
  const mediaKey = dramaImageKey(bytes)
  const target = resolveWorkspaceRelativePath(root, mediaKey)
  if (!fs.existsSync(target)) {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const temp = target + '.' + randomUUID() + '.tmp'
    try {
      fs.writeFileSync(temp, bytes, { flag: 'wx' })
      fs.renameSync(temp, target)
    } finally {
      fs.rmSync(temp, { force: true })
    }
  }
  return { projectId, mediaKey, url: localAssetUrl(projectId, mediaKey), name }
}
