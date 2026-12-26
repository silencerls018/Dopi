import type { FileEntry } from '@zip.js/zip.js/index-native.js'

const megabyte = 1024 * 1024
const maxText = 2 * megabyte
const decoder = new TextDecoder('utf-8', { fatal: true })

class InvalidFile extends Error {}

function decode(bytes: Uint8Array): string {
  try {
    return decoder.decode(bytes)
  } catch {
    throw new InvalidFile('配色文本必须使用 UTF-8 编码。')
  }
}

// Consume selected documents in memory. Nothing is written to disk or executed.
async function extract(entry: FileEntry) {
  const bytes = new Uint8Array(entry.uncompressedSize)
  let position = 0
  await entry.getData(new WritableStream<Uint8Array>({
    write(chunk) {
      if (position + chunk.length > bytes.length) throw new InvalidFile('配色文本实际长度超过压缩包声明的大小。')
      bytes.set(chunk, position)
      position += chunk.length
    },
  }))
  if (position !== bytes.length) throw new InvalidFile('压缩包中的文本不完整。')
  return decode(bytes)
}

function safeName(name: string) {
  const path = name.normalize('NFC').replaceAll('\\', '/').replace(/\/$/, '')
  if (path.length > 1024 || /[:\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(path) ||
      path.split('/').some(part => !part || /[ .]$/.test(part))) {
    throw new InvalidFile('配色包里有无效的文件路径。')
  }
  return path
}

async function readZip(file: Blob) {
  const { BlobReader, ZipReader } = await import('@zip.js/zip.js/index-native.js')
  const reader = new ZipReader(new BlobReader(file), {
    useWebWorkers: false, useCompressionStream: true, strictness: 'strict',
    checkSignature: true, checkOverlappingEntry: true,
  })
  const seen = new Set<string>()
  const docs = new Map<string, string>()
  let total = 0
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (seen.size >= 512) throw new InvalidFile('配色包最多包含 512 个文件和目录。')
      const path = safeName(entry.filename)
      const key = path.toLowerCase()
      if (seen.has(key)) throw new InvalidFile('配色包内有重复文件路径。')
      seen.add(key)
      if (entry.symlink || entry.encrypted) throw new InvalidFile('请移除符号链接或解密后再导入。')
      if (entry.directory || !/\.(?:json|md)$/i.test(path) || /(?:^|\/)(?:__MACOSX\/|\._)/i.test(path)) continue
      if (!Number.isSafeInteger(entry.uncompressedSize) || entry.uncompressedSize < 0 || entry.uncompressedSize > maxText) {
        throw new InvalidFile('每份配色文本最多 2 MB。')
      }
      total += entry.uncompressedSize
      if (total > 8 * megabyte) throw new InvalidFile('配色文本解压后合计不能超过 8 MB。')
      docs.set(path, await extract(entry))
    }
    return docs
  } finally {
    await reader.close()
  }
}

export async function readPaletteFiles(file: File): Promise<Map<string, string>> {
  if (!/\.(?:md|json|zip|skill)$/i.test(file.name)) throw new InvalidFile('请选择 ZIP、.skill、Markdown 或 JSON 文件。')
  if (!file.size) throw new InvalidFile('配色文件为空。')
  if (file.size > 32 * megabyte) throw new InvalidFile('配色文件不能超过 32 MB。')
  const skillText = /\.skill$/i.test(file.name) && !(/^PK/.test(await file.slice(0, 2).text()))
  if (skillText || /\.(?:json|md)$/i.test(file.name)) {
    if (file.size > maxText) throw new InvalidFile('每份配色文本最多 2 MB。')
    const body = decode(new Uint8Array(await file.arrayBuffer()))
    return new Map([[skillText ? 'SKILL.md' : file.name, body]])
  }
  try {
    return await readZip(file)
  } catch (error) {
    if (error instanceof InvalidFile) throw error
    throw new Error('无法读取配色包。请检查 ZIP 是否完整，或直接导入配色 JSON。', { cause: error })
  }
}
