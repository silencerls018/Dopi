import type { CanvasAssistantAttachment } from '../shared/canvasAttachments'
import { isDramaImageKey } from '../shared/drama/managedImageKey'
import { readVerifiedDramaImage } from './libraryStore'

/** A selected writing Skill imports its reference images as content-addressed project assets. */
export async function readDramaReferenceImage(root: string, projectId: string, attachment: CanvasAssistantAttachment, signal: AbortSignal) {
  signal.throwIfAborted()
  const prefix = 'oxlyc-local://asset/' + encodeURIComponent(projectId) + '/'
  const key = attachment.url.startsWith(prefix) ? attachment.url.slice(prefix.length) : ''
  if (attachment.kind !== 'image' || !isDramaImageKey(key)) {
    throw new Error('拆解只能读取本项目中随本次任务附加的参考图。')
  }
  return readVerifiedDramaImage(root, key, signal)
}
