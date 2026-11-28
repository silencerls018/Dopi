import { COMPOSER_ATTACHMENT_MAX_BYTES, type ComposerAttachment } from '../../ai/composer/composerAttachmentTypes'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'

export const nativeCanvasAttachmentLimit = (file: Pick<File, 'name' | 'type'>) =>
  file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|m4v|avi)$/i.test(file.name) ? 256 * 1024 * 1024 : COMPOSER_ATTACHMENT_MAX_BYTES

export function readyCanvasAttachments(items: ComposerAttachment[], projectId: string, canvasId: string): CanvasAssistantAttachment[] {
  return items.flatMap(item => item.status !== 'ready' || !item.url || (item.source && (item.source.projectId !== projectId || item.source.canvasId !== canvasId)) ? [] : [{
    id: item.id, url: item.url, fileName: item.fileName, contentType: item.contentType, kind: item.kind, sizeBytes: item.sizeBytes,
    ...(item.source ? { source: { ...item.source } } : {}),
  }])
}
