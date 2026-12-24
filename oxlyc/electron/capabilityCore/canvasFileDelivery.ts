import fs from 'node:fs'
import path from 'node:path'
import { CANVAS_FILE_PREFIX, isCanvasDeliveryFileName } from '../shared/assistantFiles'

const maxBytes = 1024 * 1024
type Delivery = { fileName: string; content: string }

const cueTime = /^\s*(\d{1,6}:[0-5]\d:[0-5]\d[,.]\d{3})\s*-->\s*(\d{1,6}:[0-5]\d:[0-5]\d[,.]\d{3})(?:\s+.*)?$/u

function milliseconds(value: string) {
  const [h, m, s, ms] = value.split(/[:,.]/u).map(Number)
  return ((h * 60 + m) * 60 + s) * 1000 + ms
}

// Both full-file delivery and per-cue corrections use the same validation.
// Keep the original timing line (including positioning tags) for edited files.
export function parseCanvasSrt(text: string) {
  const blocks = text.trim().replace(/\r\n?/g, '\n').split(/\n(?:[ \t]*\n)+/)
  return blocks.map((block, index) => {
    const [number, time, ...lines] = block.split('\n')
    const match = cueTime.exec(time)
    if (!/^\d+$/.test(number.trim()) || !match || milliseconds(match[1]) >= milliseconds(match[2]) ||
        !lines.some(line => line.trim()) || lines.some(line => /^\s*\d+:\d+:.*-->/.test(line))) {
      throw new Error('SRT 第 ' + (index + 1) + ' 条需要序号、有效的起止时间码和字幕正文，各条之间请留空行。')
    }
    return { time, key: match.slice(1, 3).join(' ').replaceAll('.', ','), text: lines.join('\n') }
  })
}

function validate({ fileName, content }: Delivery) {
  if (!isCanvasDeliveryFileName(fileName)) throw new Error('请使用支持的文本文件名，不要包含目录或特殊路径。')
  if (typeof content !== 'string' || !content.trim()) throw new Error('文件内容不能为空。')
  if (Buffer.byteLength(content, 'utf8') > maxBytes) throw new Error('单个文件不能超过 1 MiB。')
  if (content.includes('\0') || /\p{Cs}/u.test(content)) throw new Error('文件含有无效文本，无法生成 UTF-8 文件。')
  const ext = path.extname(fileName).toLowerCase()
  if (ext === '.srt') parseCanvasSrt(content)
  if (ext === '.json') {
    try { JSON.parse(content) } catch { throw new Error('JSON 格式无效，请检查完整内容后再生成。') }
  }
  return Buffer.from(content, 'utf8')
}

function deliveryDirectory(root: string) {
  if (!path.isAbsolute(root) || !fs.lstatSync(root).isDirectory()) throw new Error('找不到当前项目目录。')
  let dir = fs.realpathSync.native(root)
  // Do not create a child through a redirected exports directory, even temporarily.
  for (const part of CANVAS_FILE_PREFIX.slice(2, -1).split('/')) {
    dir = path.join(dir, part)
    try { fs.mkdirSync(dir, { mode: 0o700 }) }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error }
    if (!fs.lstatSync(dir).isDirectory() || path.relative(dir, fs.realpathSync.native(dir))) {
      throw new Error('项目导出目录必须是普通文件夹，不能通过链接重定向。')
    }
  }
  return dir
}

function createExclusive(file: string, bytes: Buffer) {
  let fd: number
  try { fd = fs.openSync(file, 'wx', 0o600) }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false
    throw error
  }
  try {
    const opened = fs.fstatSync(fd)
    try {
      const dir = path.dirname(file)
      if (path.relative(dir, fs.realpathSync.native(dir))) throw new Error('导出目录已更改，请重试。')
      fs.writeFileSync(fd, bytes)
      if (fs.fstatSync(fd).size !== bytes.length) throw new Error('写入不完整，请检查可用空间。')
    } catch (error) {
      // A failed write must not remove a replacement file or a pre-existing export.
      const current = fs.lstatSync(file, { throwIfNoEntry: false })
      if (current?.dev === opened.dev && current.ino === opened.ino) fs.unlinkSync(file)
      throw error
    }
  } finally { fs.closeSync(fd) }
  return true
}

export function writeCanvasDelivery(root: string, input: Delivery, assertActive: () => void) {
  const bytes = validate(input)
  assertActive()
  try {
    const dir = deliveryDirectory(root)
    const { name, ext } = path.parse(input.fileName)
    for (let i = 1; i <= 1000; i++) {
      const fileName = i === 1 ? input.fileName : name + ' (' + i + ')' + ext
      if (!isCanvasDeliveryFileName(fileName, true)) throw new Error('导出文件名无效。')
      assertActive()
      if (createExclusive(path.join(dir, fileName), bytes)) {
        return { ok: true as const, fileName, path: CANVAS_FILE_PREFIX + fileName, bytes: bytes.length }
      }
    }
    throw new Error('同名文件过多，请换一个文件名。')
  } catch (error) {
    if (!(error instanceof Error) || !('code' in error && 'syscall' in error)) throw error
    throw new Error('无法保存文件，请检查当前项目导出目录的写入权限和可用空间。', { cause: error })
  }
}
