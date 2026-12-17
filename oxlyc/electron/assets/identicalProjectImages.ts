import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { projectDirById } from '../projects/repository'
import { parseOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { resolveMediaPath } from './managedMedia'
import { mediaKindFromExtension } from './mediaTypes'
import { sniffMediaContentType } from './sniffMediaContentType'

const MAX_URLS = 256
const MAX_IMAGE_BYTES = 64 * 1024 * 1024
const MAX_BATCH_BYTES = 256 * 1024 * 1024
const pending = new Map<string, Promise<string[][]>>()
const lanes = [Promise.resolve(), Promise.resolve()]
let nextLane = 0
type Candidate = { url: string; key: string; file: string; info: Stats }

function unchanged(before: Stats, after: Stats): boolean {
  return after.isFile() && before.size === after.size && before.ino === after.ino && before.dev === after.dev &&
    before.mtimeMs === after.mtimeMs && before.ctimeMs === after.ctimeMs
}

async function imageDigest({ file, info }: Candidate, buffer: Buffer): Promise<string | null> {
  const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
  try {
    if (!unchanged(info, await handle.stat())) return null
    const hash = createHash('sha256')
    let position = 0
    while (position < info.size) {
      const { bytesRead } = await handle.read(buffer, 0, Math.min(info.size - position, buffer.length), position)
      if (!bytesRead) return null
      if (!position && !sniffMediaContentType(buffer.subarray(0, Math.min(bytesRead, 512)))?.startsWith('image/')) return null
      hash.update(buffer.subarray(0, bytesRead))
      position += bytesRead
    }
    return unchanged(info, await handle.stat()) ? hash.digest('hex') : null
  } finally {
    await handle.close()
  }
}

async function compareImages(projectId: string, urls: string[]): Promise<string[][]> {
  const dir = projectDirById(projectId)
  if (!dir) return []
  const root = await fs.realpath(dir)
  const bySize = new Map<number, Candidate[]>()
  for (const url of urls) {
    const target = parseOxlycLocalAssetUrl(url)
    if (!target || target.projectId !== projectId || /[:\p{Cc}]/u.test(target.relativePath) ||
      mediaKindFromExtension(target.relativePath) !== 'image') continue
    try {
      // Also resolves managed asset keys and checks real paths against the workspace boundary.
      const file = resolveMediaPath(root, target.relativePath)
      if (mediaKindFromExtension(file) !== 'image' || path.relative(file, await fs.realpath(file))) continue
      const info = await fs.lstat(file)
      if (!info.isFile() || !info.size || info.size > MAX_IMAGE_BYTES) continue
      const group = bySize.get(info.size) ?? []
      group.push({ url, key: target.relativePath, file, info })
      bySize.set(info.size, group)
    } catch { /* Missing, unsafe or stale references stay distinct. */ }
  }
  let budget = MAX_BATCH_BYTES
  const result: string[][] = []
  const buffer = Buffer.allocUnsafe(256 * 1024)
  for (const [size, candidates] of bySize) {
    if (candidates.length < 2 || size * candidates.length > budget) continue
    budget -= size * candidates.length
    const byDigest = new Map<string, Candidate[]>()
    for (const candidate of candidates) {
      const digest = await imageDigest(candidate, buffer).catch(() => null)
      if (!digest) continue
      const group = byDigest.get(digest) ?? []
      group.push(candidate)
      byDigest.set(digest, group)
    }
    for (const group of byDigest.values()) {
      if (group.length < 2) continue
      const matches: string[] = []
      for (const { url, key, file, info } of group) {
        try {
          // A managed key can switch to another file during comparison even if the old file still exists.
          if (resolveMediaPath(root, key) === file && unchanged(info, await fs.lstat(file))) matches.push(url)
        } catch { /* The file or its pointer changed during comparison. */ }
      }
      if (matches.length > 1) result.push(matches)
    }
  }
  return result
}

/** Only report proven duplicates. Share concurrent lookups and bound disk use across windows. */
export async function identicalProjectImages(projectId: string, urls: readonly string[]): Promise<string[][]> {
  if (typeof projectId !== 'string' || !projectId.trim() || projectId.length > 200 || /[\\/:\p{Cc}]/u.test(projectId) ||
    !Array.isArray(urls) || urls.length < 2 || urls.length > MAX_URLS) return []
  const local = [...new Set(urls.filter(url => typeof url === 'string' && url.length <= 8192 && url.startsWith('oxlyc-local://asset/')))]
  if (local.length < 2) return []
  const key = JSON.stringify([projectId, local])
  const existing = pending.get(key)
  if (existing) return existing
  const lane = nextLane
  nextLane = (lane + 1) % lanes.length
  const job = lanes[lane].then(() => compareImages(projectId, local)).catch(() => []).finally(() => pending.delete(key))
  lanes[lane] = job.then(() => undefined)
  pending.set(key, job)
  return job
}
