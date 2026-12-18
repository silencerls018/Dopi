import { Inflate } from 'fflate'
import { crc32 } from 'node:zlib'
import { NATIVE_SKILL_LIMITS, validateSkillRelativePath, validateSkillFileSet, type NativeSkillFile } from './skillFiles'

type ZipEntry = { name: string; compressed: number; size: number; crc: number; offset: number; method: number; flags: number; executable: boolean; directory: boolean }
const fail = (): never => { throw new Error('ZIP 格式损坏或使用不支持的格式（加密、分卷或 ZIP64）') }

function zipName(bytes: Uint8Array, flags: number): string {
  if (!(flags & 0x800) && bytes.some(byte => byte > 127)) throw new Error('ZIP 文件名请使用 UTF-8 编码')
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  catch { return fail() }
}

/** Inspect the central directory before inflating anything, including Unix symlink attributes. */
function inspectZip(bytes: Uint8Array): { entries: ZipEntry[]; centralStart: number } {
  if (bytes.byteLength > NATIVE_SKILL_LIMITS.archiveBytes) throw new Error('ZIP 压缩体积超过 32 MB 限制')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.byteLength - 22
  const earliest = Math.max(0, end - 65535)
  for (; end >= earliest; end--) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === bytes.byteLength) break
  }
  if (end < earliest || view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) fail()
  const count = view.getUint16(end + 10, true)
  const centralStart = view.getUint32(end + 16, true)
  const centralSize = view.getUint32(end + 12, true)
  if (count !== view.getUint16(end + 8, true) || count === 0xffff || centralStart + centralSize !== end) fail()
  if (count > NATIVE_SKILL_LIMITS.files) throw new Error('ZIP 文件数量超过限制（512 个）')
  let cursor = centralStart, total = 0
  const entries: ZipEntry[] = [], names = new Set<string>()
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50) fail()
    const flags = view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true)
    const compressed = view.getUint32(cursor + 20, true), size = view.getUint32(cursor + 24, true)
    const length = view.getUint16(cursor + 28, true), extra = view.getUint16(cursor + 30, true), comment = view.getUint16(cursor + 32, true)
    const attributes = view.getUint32(cursor + 38, true), offset = view.getUint32(cursor + 42, true)
    if (cursor + 46 + length + extra + comment > end || flags & 1 || ![0, 8].includes(method)
      || view.getUint16(cursor + 34, true) || [compressed, size, offset].includes(0xffffffff)) fail()
    const name = zipName(bytes.subarray(cursor + 46, cursor + 46 + length), flags)
    const safe = validateSkillRelativePath(name), directory = name.endsWith('/')
    const mode = attributes >>> 16, kind = mode & 0o170000
    if (kind === 0o120000 || attributes & 0x400) throw new Error('ZIP 不能包含符号链接')
    if (kind && kind !== 0o100000 && kind !== 0o040000) throw new Error('ZIP 不能包含特殊文件')
    if (kind === 0o040000 && !directory) fail()
    const key = safe.toLowerCase()
    if (names.has(key)) throw new Error('ZIP 包含重名路径（不区分大小写）')
    names.add(key)
    total += size
    if (size > NATIVE_SKILL_LIMITS.fileBytes || total > NATIVE_SKILL_LIMITS.totalBytes) throw new Error('ZIP 解压体积超过限制')
    if (directory && size) fail()
    entries.push({ name, compressed, size, crc: view.getUint32(cursor + 16, true), offset, method, flags, executable: Boolean(mode & 0o111), directory })
    cursor += 46 + length + extra + comment
  }
  if (cursor !== end) fail()
  return { entries, centralStart }
}

function* checkedZipEntries(bytes: Uint8Array) {
  const { entries, centralStart } = inspectZip(bytes)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const ranges: Array<[number, number]> = []
  for (const entry of entries) {
    const offset = entry.offset
    if (offset + 30 > centralStart || view.getUint32(offset, true) !== 0x04034b50) fail()
    const flags = view.getUint16(offset + 6, true), method = view.getUint16(offset + 8, true)
    const length = view.getUint16(offset + 26, true), extra = view.getUint16(offset + 28, true)
    const start = offset + 30 + length + extra, end = start + entry.compressed
    if (end > centralStart || start > centralStart || flags !== entry.flags || method !== entry.method) fail()
    if (zipName(bytes.subarray(offset + 30, offset + 30 + length), flags) !== entry.name) fail()
    if (!(flags & 8) && (view.getUint32(offset + 18, true) !== entry.compressed || view.getUint32(offset + 22, true) !== entry.size)) fail()
    ranges.push([offset, end])
    if (ranges.some(([previousStart, previousEnd], index) => index < ranges.length - 1 && offset < previousEnd && end > previousStart)) fail()
    yield { entry, start, end }
  }
}

/** Some libarchive builds substitute '*' for non-ASCII names. Match its
 * already decoded bytes to verified local headers in physical file order. */
export function restoreZipNames(bytes: Uint8Array, files: NativeSkillFile[]): NativeSkillFile[] {
  const entries = [...checkedZipEntries(bytes)].map(row => row.entry).filter(entry => !entry.directory)
    .sort((a, b) => a.offset - b.offset)
  if (files.length !== entries.length) fail()
  return entries.map((entry, index) => {
    const file = files[index]
    if (entry.size !== file.bytes.byteLength || entry.crc !== crc32(file.bytes)) fail()
    return { ...file, relativePath: entry.name }
  })
}

export function readBoundedZip(bytes: Uint8Array): NativeSkillFile[] {
  const files: NativeSkillFile[] = []
  for (const { entry, start, end } of checkedZipEntries(bytes)) {
    const chunks: Uint8Array[] = []
    let actualSize = 0, complete = false
    const accept = (chunk: Uint8Array, final: boolean): void => {
      actualSize += chunk.byteLength
      if (actualSize > entry.size || actualSize > NATIVE_SKILL_LIMITS.fileBytes) throw new Error('ZIP 解压体积与声明不符或超过限制')
      chunks.push(chunk); complete = final
    }
    if (entry.method === 0) accept(bytes.subarray(start, end), true)
    else {
      // Small input chunks bound transient inflation even when an archive lies about its output size.
      const inflater = new Inflate(accept)
      if (start === end) inflater.push(new Uint8Array(), true)
      for (let position = start; position < end; position += 1024) inflater.push(bytes.subarray(position, Math.min(position + 1024, end)), position + 1024 >= end)
    }
    if (!complete || actualSize !== entry.size) fail()
    const content = Buffer.concat(chunks, actualSize)
    if (crc32(content) !== entry.crc) throw new Error('ZIP 文件校验失败，请重新下载')
    if (!entry.directory) files.push({ relativePath: entry.name, bytes: content, executable: entry.executable })
  }
  validateSkillFileSet(files)
  return files
}

export function readSkillZip(bytes: Uint8Array, allowArchiveSidecars = false): NativeSkillFile[] {
  const files = readBoundedZip(bytes)
  if (allowArchiveSidecars) {
    const resources = files.filter(file => !file.relativePath.startsWith('__MACOSX/') && !/(?:^|\/)\.DS_Store$/.test(file.relativePath))
    const entries = resources.filter(file => /(?:^|\/)SKILL\.md$/.test(file.relativePath))
    if (entries.length !== 1) throw new Error('压缩包需要包含一个独立的 SKILL.md。')
    // Use only the package subtree. Distribution zips may place a standalone README beside it.
    const prefix = entries[0].relativePath.slice(0, -'SKILL.md'.length)
    return resources.filter(file => file.relativePath.startsWith(prefix))
      .map(file => ({ ...file, relativePath: file.relativePath.slice(prefix.length) }))
  }
  if (files.some(file => file.relativePath === 'SKILL.md')) return files
  const roots = new Set(files.map(file => file.relativePath.split('/')[0]))
  if (roots.size !== 1) throw new Error('ZIP 必须包含一个 Skill，且根目录有 SKILL.md')
  const prefix = `${[...roots][0]}/`
  const normalized = files.map(file => ({ ...file, relativePath: file.relativePath.slice(prefix.length) }))
  if (!normalized.some(file => file.relativePath === 'SKILL.md')) throw new Error('ZIP 的 Skill 根目录缺少 SKILL.md')
  validateSkillFileSet(normalized)
  return normalized
}
