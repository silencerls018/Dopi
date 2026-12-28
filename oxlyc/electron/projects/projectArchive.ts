import { desktopT } from '../i18n'
import { invalidFilenameCharacter } from '../shared/textCharacters'
import { randomUUID } from 'node:crypto'
import { openAsBlob, promises as fs } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import path from 'node:path'
import type { ZipWriter, Entry } from '@zip.js/zip.js'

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

export type PackageAsset = { relative: string; size: number; mtimeMs: number; embedded?: Uint8Array }
export type PackageEntry = PackageAsset | { relative: string; json: unknown }

// Every part, including intermediate directories, must be an ordinary file or
// folder inside the project. A junction must not turn a media scan into a backup.
export async function checkedPackagePath(root: string, relative: string) {
  let target = root
  for (const part of relative.split('/')) {
    checkComponent(part)
    target = path.join(target, part)
    const stat = await fs.lstat(target)
    if (stat.isSymbolicLink()) throw new Error('无法打包链接：' + relative)
  }
  return target
}

async function addEntries(writer: ZipWriter<unknown>, root: string, entries: PackageEntry[]) {
  const { BlobReader, TextReader, Uint8ArrayReader } = await import('@zip.js/zip.js')
  const names = new Map<string, string>()
  for (const entry of entries) {
    const parts = entry.relative.split('/')
    let prefix = ''
    for (const [index, part] of parts.entries()) {
      checkComponent(part)
      const name = prefix + part
      const directory = index < parts.length - 1
      const key = portableKey(name)
      const prior = names.get(key)
      if (prior && (!directory || prior !== name + '/')) throw new Error('压缩包内的路径重名：' + name)
      names.set(key, name + (directory ? '/' : ''))
      prefix = name + '/'
    }
    if ('json' in entry) {
      await writer.add(entry.relative, new TextReader(JSON.stringify(entry.json)), { level: 1 })
      continue
    }
    if (parts.some(part => part.startsWith('.'))) throw new Error('无法打包隐藏文件：' + entry.relative)
    if (entry.embedded) {
      await writer.add(entry.relative, new Uint8ArrayReader(entry.embedded), { level: 0 })
      continue
    }
    const file = await checkedPackagePath(root, entry.relative)
    const stat = await fs.lstat(file)
    if (!stat.isFile() || stat.size !== entry.size || stat.mtimeMs !== entry.mtimeMs) {
      throw new Error('素材已变化，请重新打包：' + entry.relative)
    }
    const blob = await openAsBlob(file)
    const stored = /\.(?:mp4|mov|mkv|mp3|aac|flac|png|jpe?g|webp|gif|webm)$/i.test(entry.relative)
    await writer.add(entry.relative, new BlobReader(blob), { lastModDate: stat.mtime, level: stored ? 0 : 1 })
  }
}

export async function writeProjectArchive(projectDir: string, zipPath: string, entries: PackageEntry[]): Promise<void> {
  const root = await fs.realpath(projectDir)
  const parent = await fs.realpath(path.dirname(zipPath))
  const inside = path.relative(root, parent)
  if (!path.isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + path.sep)) {
    throw new Error('请将压缩包保存在项目文件夹之外')
  }
  const { ZipWriter } = await import('@zip.js/zip.js')
  const temporary = path.join(parent, '.dopi-' + randomUUID() + '.tmp')
  const file = await fs.open(temporary, 'wx', 0o600)
  try {
    try {
      const writer = new ZipWriter(fileSink(file), { useWebWorkers: false })
      await addEntries(writer, root, entries)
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
  const hasManifest = (prefix: string) => files.has(prefix + '.oxlyc/project.json')
  if (hasManifest('')) return { prefix: '', size }
  const [wrapper] = roots
  if (roots.size === 1 && hasManifest(wrapper + '/')) return { prefix: wrapper, size }
  if (files.has('project.json') || (roots.size === 1 && files.has(wrapper + '/project.json'))) throw new Error(desktopT('workspace.unsupportedFormat'))
  throw new Error('压缩包内未找到单个 DOPI 项目，请选择项目压缩包')
}

/** The caller owns this fresh staging directory and discards it if import fails. */
export async function extractProjectArchive(zipPath: string, stagingDir: string): Promise<string> {
  if (!(await fs.lstat(stagingDir)).isDirectory() || (await fs.readdir(stagingDir)).length) {
    throw new Error('导入项目需要独立的空临时文件夹')
  }
  const { ZipReader, BlobReader } = await import('@zip.js/zip.js')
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
