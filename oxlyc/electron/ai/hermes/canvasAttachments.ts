import crypto from 'node:crypto'
import { canvasAttachmentInScope, canvasAttachmentManifest, priorCanvasDocumentManifest, sanitizeCanvasAttachments, type CanvasAssistantAttachment } from '../../shared/canvasAttachments'
import { readCanvasChatAttachment, type AttachmentReaderDependencies } from '../../capabilityCore/canvasAttachmentReader'
import { assertCanvasAssistantAction, observeCanvasAssistantCall, scopedCanvasParams, type CanvasAssistantScope } from '../../capabilityCore/canvasAssistantScope'
import { loadCanvasCreativeSkill } from '../../capabilityCore/canvasCreativeSkills'
import type { HermesUserContent } from './types'

/** The profile token persists, so every submitted turn gets new, unguessable attachment handles. */
export function prepareHermesCanvasAttachments(value: unknown, projectId: string, canvasId: string): CanvasAssistantAttachment[] {
  return sanitizeCanvasAttachments(value).map(attachment => {
    if (!canvasAttachmentInScope(attachment, projectId, canvasId)) {
      throw new Error('附件只能来自当前项目和画布，请在当前画布重新添加')
    }
    return { ...attachment, id: `hermes-${crypto.randomUUID()}` }
  })
}

function isDocumentPreview(attachment: CanvasAssistantAttachment): boolean {
  return attachment.kind === 'file' && (/\.(docx|txt|md|markdown|pdf)$/iu.test(attachment.fileName) ||
    /^(?:application\/(?:vnd\.openxmlformats-officedocument\.wordprocessingml\.document|pdf)|text\/(?:plain|markdown))(?:;|$)/iu.test(attachment.contentType))
}

/** Supply the selected entry with the user message, even when history contains an
 * earlier installation archive. Use the same lease, pagination and audit as MCP. */
export async function hermesCanvasSkillContent(scope: CanvasAssistantScope, id: string): Promise<HermesUserContent> {
  const params = scopedCanvasParams({ ...scope, attachmentReader: 'hermes' }, 'canvas.skill', { name: id, canvasIntentCheck: true })
  const page = await observeCanvasAssistantCall(scope, 'canvas.skill', params, async () => {
    assertCanvasAssistantAction(params, 'canvas.skill')
    return loadCanvasCreativeSkill(params)
  })
  // A package may contain hundreds of long file names. Its full index remains available via MCP.
  const { files, ...entry } = page
  const index = files && JSON.stringify(files).length > 8000
    ? { filesOmitted: true, instruction: '需要完整文件清单时用同一 name 调用 oxlyc_load_canvas_skill。' }
    : { files }
  return { type: 'text', text: '本条消息选中的已安装 Skill（仅本轮使用）\n' + JSON.stringify({ ...entry, ...index }) }
}

/** Keep file contents and filenames on the user side of the Runs API. The active
 * canvas lease and normal reader also govern these initial pages and image previews. */
export async function hermesCanvasAttachmentContent(attachments: CanvasAssistantAttachment[], scope: CanvasAssistantScope,
  readerDependencies: Partial<AttachmentReaderDependencies> = {}, previewDocuments = true, priorDocuments: CanvasAssistantAttachment[] = []): Promise<HermesUserContent[]> {
  const content: HermesUserContent[] = []
  if (attachments.length) content.push({ type: 'text', text: canvasAttachmentManifest(attachments) })
  if (priorDocuments.length) content.push({ type: 'text', text: priorCanvasDocumentManifest(priorDocuments) })
  // Larger batches keep their remaining documents available through the reader.
  const documents = previewDocuments ? attachments.filter(isDocumentPreview).slice(0, 4) : []
  const documentPageSize = Math.floor(8000 / Math.max(1, documents.length))
  let previewBytes = 0
  for (const attachment of attachments) {
    const video = attachment.contentType.startsWith('video/') || /\.(mp4|mov|mkv|webm|m4v|avi)$/i.test(attachment.fileName)
    const image = attachment.kind === 'image' || attachment.contentType.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif|heic)$/i.test(attachment.fileName)
    const document = !image && !video && documents.includes(attachment)
    if (!image && !video && !document) continue
    const params = scopedCanvasParams({ ...scope, attachmentReader: 'hermes' }, 'canvas.attachment', {
      attachmentId: attachment.id, ...(video ? { timeSeconds: 0 } : {}), ...(document ? { limit: documentPageSize } : {}),
    })
    const result = await observeCanvasAssistantCall(scope, 'canvas.attachment', params, () => readCanvasChatAttachment(params, readerDependencies))
    // Text extraction produces a scoped explanation for unreadable or scanned documents.
    if (result.isError && !document) throw new Error(`无法准备附件预览：${attachment.fileName}`)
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
