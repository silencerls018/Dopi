import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { CANVAS_FILE_PREFIX, isCanvasVideoFileName } from '../shared/assistantFiles'
import { canvasVideoInput, type CanvasVideoInput } from '../shared/canvasVideoTool'
import { isCanvasVideoAttachment, type CanvasVideoRequest } from '../shared/canvasVideoRequest'
import { canvasVideoTurn, resolveCanvasAssistantAttachment } from './canvasAssistantScope'
import { resolveAttachmentAsset } from './canvasAttachmentReader'
import { deliveryDirectory } from './canvasFileDelivery'
import { CanvasVideoError, transcodeCanvasVideo } from './canvasVideoTranscode'

function videoName(sourceName: string, request: CanvasVideoRequest) {
  const base = Array.from(path.parse(sourceName).name.trim()).slice(0, 42).join('')
  const suffix = request.compress ? '压缩版' : request.clip ? '截取版' : '处理版'
  return base && isCanvasVideoFileName(base + '-' + suffix + '.mp4') ? base + '-' + suffix : '视频-' + suffix
}

// Copy a verified result into an exclusively created file. Keep the descriptor identity
// for cleanup, including on cancellation and when the project is on a different drive.
async function publish(root: string, stem: string, source: string, bytes: number, signal: AbortSignal, check: () => void) {
  const dir = deliveryDirectory(root)
  for (let index = 1; index <= 1000; index++) {
    signal.throwIfAborted()
    check()
    const fileName = stem + (index === 1 ? '' : ' (' + index + ')') + '.mp4'
    if (!isCanvasVideoFileName(fileName)) throw new CanvasVideoError('无法安全创建视频文件名。')
    const destination = path.join(dir, fileName)
    let fd: number
    try { fd = fs.openSync(destination, 'wx', 0o600) }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue
      throw error
    }
    const opened = fs.fstatSync(fd)
    const unchanged = () => {
      const item = fs.lstatSync(destination, { throwIfNoEntry: false })
      return item && opened.dev === item.dev && opened.ino === item.ino ? item : undefined
    }
    try {
      if (path.relative(dir, fs.realpathSync.native(dir))) throw new CanvasVideoError('项目导出目录已更改。')
      const output = fs.createWriteStream(destination, { fd, autoClose: true })
      fd = -1
      await pipeline(fs.createReadStream(source), output, { signal })
      signal.throwIfAborted()
      check()
      if (unchanged()?.size !== bytes || path.relative(dir, fs.realpathSync.native(dir)))
        throw new CanvasVideoError('视频文件没有完整保存，请检查项目目录。')
      return { ok: true as const, fileName, bytes, path: CANVAS_FILE_PREFIX + fileName }
    } catch (error) {
      if (fd >= 0) fs.closeSync(fd)
      if (unchanged()) fs.unlinkSync(destination)
      throw error
    }
  }
  throw new CanvasVideoError('项目中存在过多同名视频。')
}

async function processAttachment(params: Record<string, unknown>, request: CanvasVideoRequest, input: CanvasVideoInput) {
  const { attachment, signal } = resolveCanvasAssistantAttachment({ ...params, attachmentId: input.attachmentId })
  if (!isCanvasVideoAttachment(attachment)) throw new CanvasVideoError('请选择本轮附加的视频。')
  const { projectDirById } = await import('../projects/repository')
  const id = String(params.projectId), root = projectDirById(id)
  if (!root) throw new CanvasVideoError('找不到本轮视频所属项目。')
  const source = await resolveAttachmentAsset(attachment.url, id, root).catch(error => {
    throw new CanvasVideoError('无法读取本项目中的视频附件，请重新添加原视频。', { cause: error })
  })
  return transcodeCanvasVideo(source, input, request, signal, async ({ file, bytes, originalBytes, info, limit }, work) => {
    const check = () => {
      canvasVideoTurn(params)
      if (projectDirById(id) !== root) throw new CanvasVideoError('视频所属项目已移动，请重试。')
    }
    check()
    const saved = await publish(root, videoName(attachment.fileName, request), file, bytes, work, check)
    return { ...saved, originalBytes, limitBytes: limit, width: info.width, height: info.height,
      durationSeconds: info.durationSeconds, hasAudio: info.hasAudio }
  })
}

type VideoReceipt = Awaited<ReturnType<typeof processAttachment>>
const jobs = new WeakMap<AbortSignal, Map<string, Promise<VideoReceipt>>>()

export async function processCanvasVideo(params: Record<string, unknown>) {
  const request = canvasVideoTurn(params)
  const input = canvasVideoInput.parse(params.request)
  const { signal } = resolveCanvasAssistantAttachment({ ...params, attachmentId: input.attachmentId })
  const key = JSON.stringify(input)
  const pending = jobs.get(signal) ?? new Map<string, Promise<VideoReceipt>>()
  jobs.set(signal, pending)
  const existing = pending.get(key)
  if (existing) return existing
  if (pending.size >= 8) throw new CanvasVideoError('一次最多处理 8 份视频。')
  // Sequential encodes avoid a burst of identical decoder work on lower-memory desktops.
  const last = [...pending.values()].at(-1)
  const job = Promise.resolve(last).catch(() => {}).then(() => {
    signal.throwIfAborted()
    return processAttachment(params, request, input)
  })
  pending.set(key, job)
  try { return await job } catch (error) {
    pending.delete(key)
    throw error
  }
}
