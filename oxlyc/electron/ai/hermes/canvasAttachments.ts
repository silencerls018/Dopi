import crypto from 'node:crypto'
import { sanitizeCanvasAttachments, type CanvasAssistantAttachment } from '../../shared/canvasAttachments'
import { readCanvasChatAttachment, type AttachmentReaderDependencies } from '../../capabilityCore/canvasAttachmentReader'
import { observeCanvasAssistantCall, scopedCanvasParams, type CanvasAssistantScope } from '../../capabilityCore/canvasAssistantScope'
import type { HermesUserContent } from './types'

/** The profile token persists, so every submitted turn gets new, unguessable attachment handles. */
export function prepareHermesCanvasAttachments(value: unknown, projectId: string, canvasId: string): CanvasAssistantAttachment[] {
  return sanitizeCanvasAttachments(value).map(attachment => {
    const match = /^oxlyc-local:\/\/asset\/([^/]+)\//.exec(attachment.url)
    let assetProject = ''
    try { assetProject = decodeURIComponent(match?.[1] || '') } catch { /* rejected below */ }
    if (assetProject !== projectId || attachment.source && (attachment.source.projectId !== projectId || attachment.source.canvasId !== canvasId)) {
      throw new Error('附件只能来自当前项目和画布，请在当前画布重新添加')
    }
    return { ...attachment, id: `hermes-${crypto.randomUUID()}` }
  })
}

/** Hermes MCP caches image blocks as MEDIA paths. Send previews through its native multimodal Runs input instead. */
export async function hermesCanvasAttachmentContent(attachments: CanvasAssistantAttachment[], scope: CanvasAssistantScope,
  readerDependencies: Partial<AttachmentReaderDependencies> = {}): Promise<HermesUserContent[]> {
  const content: HermesUserContent[] = []
  let previewBytes = 0
  for (const attachment of attachments) {
    const video = attachment.contentType.startsWith('video/') || /\.(mp4|mov|mkv|webm|m4v|avi)$/i.test(attachment.fileName)
    const image = attachment.kind === 'image' || attachment.contentType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(attachment.fileName)
    if (!image && !video) continue // Documents stay paginated through the attachment tool.
    const params = scopedCanvasParams({ ...scope, attachmentReader: 'hermes' }, 'canvas.attachment', {
      attachmentId: attachment.id, ...(video ? { timeSeconds: 0 } : {}),
    })
    const result = await observeCanvasAssistantCall(scope, 'canvas.attachment', params, () => readCanvasChatAttachment(params, readerDependencies))
    if (result.isError) throw new Error(`无法准备附件预览：${attachment.fileName}`)
    for (const part of result.content) {
      if (part.type === 'text') content.push(part)
      else {
        previewBytes += part.data.length
        // Upstream /v1/runs has a 10 MB body limit; retain room for prompt and instructions.
        if (previewBytes > 8_000_000) throw new Error('本条消息的图片预览过多，请分批发送附件')
        content.push({ type: 'image_url', image_url: { url: `data:${part.mimeType};base64,${part.data}` } })
      }
    }
  }
  return content
}
