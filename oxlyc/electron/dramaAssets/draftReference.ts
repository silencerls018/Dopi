import fs from 'node:fs/promises'
import type { CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { dramaImageKey, maxDramaImageBytes } from './libraryStore'

/** A selected writing Skill imports its reference images as content-addressed project assets. */
export async function readDramaReferenceImage(root: string, projectId: string, attachment: CanvasAssistantAttachment, signal: AbortSignal) {
  signal.throwIfAborted()
  const prefix = 'oxlyc-local://asset/' + encodeURIComponent(projectId) + '/'
  const key = attachment.url.startsWith(prefix) ? attachment.url.slice(prefix.length) : ''
  if (attachment.kind !== 'image' || !/^\.oxlyc\/drama-media\/[a-f0-9]{64}\.(png|jpg|webp|gif|avif|bmp)$/.test(key)) {
    throw new Error('拆解只能读取本项目中随本次任务附加的参考图。')
  }
  const file = resolveWorkspaceRelativePath(root, key)
  const stat = await fs.lstat(file)
  if (!stat.isFile() || stat.size > maxDramaImageBytes) throw new Error('拆解参考图无效或超过大小上限。')
  const bytes = await fs.readFile(file, { signal })
  if (dramaImageKey(bytes) !== key) throw new Error('拆解参考图已变更，请重新选择写词 Skill。')
  return bytes
}
