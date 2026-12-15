import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { dramaImageFilename, dramaImageFileStem } from './imageFileNames'
import { isDramaImageKey } from '../shared/drama/managedImageKey'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { readVerifiedDramaImage } from './libraryStore'

const imageFolder = '全剧资产原图'
const pending = new Map<string, Promise<string>>()
export function hasPendingNamedImage(root: string): boolean {
  return [...pending.keys()].some(key => JSON.parse(key)[0] === root)
}

async function materialize(root: string, key: string, name: string): Promise<string> {
  const bytes = await readVerifiedDramaImage(root, key)
  const folder = resolveWorkspaceRelativePath(root, imageFolder)
  await fs.mkdir(folder, { recursive: true })
  if (!(await fs.lstat(folder)).isDirectory()) throw new Error('全剧资产原图目录不可用。')
  let staged: string | undefined
  try {
    for (let index = 0; ; index++) {
      const filename = dramaImageFilename(key, name, index)
      const target = path.join(folder, filename)
      const relative = imageFolder + '/' + filename
      const stat = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error
        return null
      })
      if (stat) {
        if (stat.isFile() && stat.size === bytes.length && (await fs.readFile(target)).equals(bytes)) return relative
        continue
      }
      if (!staged) {
        // Publish a verified snapshot, independent of subsequent edits to either file.
        const temp = path.join(folder, '.dopi-' + randomUUID() + '.tmp')
        const handle = await fs.open(temp, 'wx')
        staged = temp
        try { await handle.writeFile(bytes) } finally { await handle.close() }
      }
      try {
        // A hard link publishes the completed staging file in one step. The hashed source is a separate file.
        try { await fs.link(staged, target) } catch (error) {
          if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
          // Some removable volumes and network shares do not support hard links.
          await fs.copyFile(staged, target, constants.COPYFILE_EXCL)
        }
        return relative
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        // Another writer claimed this name. Compare its file on the next pass.
        index--
      }
    }
  } finally {
    if (staged) await fs.rm(staged, { force: true })
  }
}

export async function prepareNamedDramaImage(root: string, mediaKey: string, displayName: string): Promise<string> {
  if (!isDramaImageKey(mediaKey) || typeof displayName !== 'string') throw new Error('资产图片参数无效。')
  const name = dramaImageFileStem(displayName)
  const request = JSON.stringify([root, mediaKey, process.platform === 'win32' ? name.toLowerCase() : name])
  const active = pending.get(request)
  if (active) return active
  const result = materialize(root, mediaKey, name)
  pending.set(request, result)
  try { return await result } finally { pending.delete(request) }
}
