import { invalidFilenameCharacter } from '../shared/textCharacters'
import { randomUUID } from 'node:crypto'
import { openAsBlob, promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { BlobReader, ZipReader, ZipWriter, type Entry } from '@zip.js/zip.js'

// The ZIP can travel between Windows and macOS. Reject names which would
// overwrite another file or acquire a different meaning on the receiving OS.
function checkComponent(name: string) {
  if (!name || invalidFilenameCharacter.test(name) || /[. ]$/u.test(name)
    || /^(?:CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|(?:COM|LPT)[1-9¹²³])(?:\.|$)/iu.test(name)) {
    throw new Error('项目包含无法跨平台还原的文件名：' + name)
  }
}

function portableKey(name: string) {
  return name.normalize('NFC').toUpperCase()
}

function fileSink(file: FileHandle, maxBytes = Infinity) {
  let written = 0
  return new WritableStream<Uint8Array>({
    async write(chunk) {
      written += chunk.byteLength
      if (written > maxBytes) throw new Error('压缩包内容超过声明的文件大小')
      await file.writeFile(chunk)
    },
  })
}

async function addDirectory(writer: ZipWriter<unknown>, folder: string, prefix: string) {
  const names = new Set<string>()
  for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
    checkComponent(entry.name)
    const relative = prefix + entry.name
    const key = portableKey(entry.name)
    if (names.has(key)) throw new Error('项目中的文件名在其他系统上会重名：' + relative)
    names.add(key)
    const absolute = path.join(folder, entry.name)
    const stat = await fs.lstat(absolute)
    if (stat.isDirectory()) {
      await writer.add(relative + '/', undefined, { directory: true, lastModDate: stat.mtime })
      await addDirectory(writer, absolute, relative + '/')
    } else if (stat.isFile()) {
      const blob = await openAsBlob(absolute)
      const stored = /\.(?:mp4|mov|mkv|mp3|aac|flac|png|jpe?g|webp|zip|gz|7z)$/i.test(relative)
      await writer.add(relative, new BlobReader(blob), { lastModDate: stat.mtime, executable: !!(stat.mode & 0o100), level: stored ? 0 : 1 })
    } else {
      throw new Error('请将链接或特殊文件替换为实际文件后重新打包：' + relative)
    }
  }
}

export async function writeProjectArchive(projectDir: string, zipPath: string): Promise<void> {
  const root = await fs.realpath(projectDir)
  const parent = await fs.realpath(path.dirname(zipPath))
  const inside = path.relative(root, parent)
  if (!path.isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + path.sep)) {
    throw new Error('请将压缩包保存在项目文件夹之外')
  }
  const temporary = path.join(parent, '.dopi-' + randomUUID() + '.tmp')
  const file = await fs.open(temporary, 'wx', 0o600)
  try {
    try {
      const writer = new ZipWriter(fileSink(file), { useWebWorkers: false })
      await addDirectory(writer, root, '')
      await writer.close()
      await file.sync()
    } finally {
      await file.close()
    }
    await fs.rename(temporary, zipPath)
  } catch (error) {
    await fs.rm(temporary, { force: true })
    throw error
  }
}

function inspectEntries(entries: Entry[]) {
  const seen = new Map<string, { name: string; directory: boolean }>()
  const files = new Set<string>()
  const roots = new Set<string>()
  let size = 0
  for (const entry of entries) {
    const kind = (entry.externalFileAttributes >>> 16) & 0o170000
    if (entry.encrypted || entry.symlink || (entry.externalFileAttributes & 0x400)
      || (kind && kind !== (entry.directory ? 0o040000 : 0o100000))) {
      throw new Error('项目压缩包包含加密条目、链接或特殊文件：' + entry.filename)
    }
    const name = entry.directory ? entry.filename.replace(/\/$/, '') : entry.filename
    const parts = name.split('/')
    let prefix = ''
    for (const [index, part] of parts.entries()) {
      checkComponent(part)
      prefix = prefix ? prefix + '/' + part : part
      const directory = index < parts.length - 1 || entry.directory
      const key = portableKey(prefix)
      const prior = seen.get(key)
      if (prior && (prior.name !== prefix || prior.directory !== directory || !directory)) {
        throw new Error('压缩包内的路径重名：' + prefix)
      }
      seen.set(key, { name: prefix, directory })
    }
    roots.add(parts[0])
    if (!entry.directory) files.add(name)
    size += entry.uncompressedSize
    if (!Number.isSafeInteger(size)) throw new Error('压缩包内文件总量过大')
  }
  const hasManifest = (prefix: string) => files.has(prefix + '.oxlyc/project.json') || files.has(prefix + 'project.json')
  if (hasManifest('')) return { prefix: '', size }
  const [wrapper] = roots
  if (roots.size === 1 && hasManifest(wrapper + '/')) return { prefix: wrapper, size }
  throw new Error('压缩包内未找到单个 DOPI 项目，请选择项目压缩包')
}

/** The caller owns this fresh staging directory and discards it if import fails. */
export async function extractProjectArchive(zipPath: string, stagingDir: string): Promise<string> {
  if (!(await fs.lstat(stagingDir)).isDirectory() || (await fs.readdir(stagingDir)).length) {
    throw new Error('导入项目需要独立的空临时文件夹')
  }
  const reader = new ZipReader(new BlobReader(await openAsBlob(zipPath)), {
    useWebWorkers: false, checkSignature: true, checkOverlappingEntry: true, strictness: 'strict',
  })
  try {
    const entries = await reader.getEntries()
    const { prefix, size } = inspectEntries(entries)
    const space = await fs.statfs(stagingDir, { bigint: true })
    if (BigInt(size) > space.bavail * space.bsize) throw new Error('磁盘可用空间不足，无法解压项目')
    for (const entry of entries) {
      const target = path.join(stagingDir, entry.filename)
      await fs.mkdir(entry.directory ? target : path.dirname(target), { recursive: true })
      if (entry.directory) continue
      const file = await fs.open(target, 'wx', entry.executable ? 0o755 : 0o644)
      try {
        await entry.getData(fileSink(file, entry.uncompressedSize))
        if (Number.isFinite(entry.lastModDate?.getTime())) await file.utimes(new Date(), entry.lastModDate)
      } finally {
        await file.close()
      }
    }
    return path.join(stagingDir, prefix)
  } finally {
    await reader.close()
  }
}
