import type { CanvasAttachmentAction } from '../../../../electron/shared/canvasAssistantQueue'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES, canvasAttachmentInScope, isCanvasPromptDocument, type CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildNativeCanvasChatAttachment } from '../model/canvasChatAttachment'
import { isScriptDocumentNode } from '../model/scriptDocument'
import { hostedAssetUrl, importWorkbenchLocalAssetFile, importWorkbenchRemoteAssetUrl } from '../../api/assetUploadApi'
import { attachmentActionPrompt } from './attachmentActionPrompt'
import { canvasNodeText } from '../../../../electron/capabilityCore/canvasNodeText'

type Attachment = CanvasAssistantAttachment
type Node = Pick<GenerationCanvasNode, 'kind' | 'prompt' | 'contentJson' | 'id' | 'result' | 'meta'>
const documents: CanvasAttachmentAction[] = ['assets', 'storyboard', 'imageNodes', 'videoNodes']
const imageFile = (file: Attachment) => file.kind === 'image' || /^image\//i.test(file.contentType)
  || /\.(?:png|jpe?g|webp|gif|bmp|avif|heic)$/iu.test(file.fileName)

export function attachmentActions(files: readonly Attachment[], node?: Node): CanvasAttachmentAction[] {
  // An upload is an asset, even if imported metadata contains a caption.
  // A draft image node may have a real prompt before it has rendered a picture.
  const authored = (node?.kind === 'image' || node?.result?.type === 'image' && node.kind !== 'asset') && !!node.prompt?.trim()
  const image = files.length ? files.every(imageFile) : node?.result?.type === 'image' && !!node.result.url
  if (image) return authored && files.length <= 1 ? ['optimize', 'reverse'] : ['reverse']
  if (node?.kind === 'image' && files.length <= 1) return authored ? ['optimize'] : []
  if (node && node.kind !== 'text') return []
  if (isScriptDocumentNode(node) && (!files.length || files.length === 1 && isCanvasPromptDocument(files[0])))
    return ['assets', 'storyboard', 'readScript', 'imageNodes', 'videoNodes']
  if (files.length ? files.every(isCanvasPromptDocument) : node?.kind === 'text' && canvasNodeText(node).trim()) return documents
  return []
}

export function scriptNodeAttachment(node: GenerationCanvasNode, projectId: string, canvasId: string): Attachment {
  const input = buildNativeCanvasChatAttachment(node, { projectId, canvasId })
  if (!input?.url || !isScriptDocumentNode(node)) throw new Error('无法读取当前项目中的剧本原件，请重新添加。')
  const { fileName, contentType, sizeBytes, source, url } = input
  if (sizeBytes && sizeBytes > CANVAS_ATTACHMENT_FILE_MAX_BYTES) throw new Error('助手单份附件上限为 30 MB，请分卷后再发送。')
  return { id: crypto.randomUUID(), fileName, contentType, sizeBytes, source, url, kind: 'file' }
}

// The floating pet has a pin, not an attachment. Save it through the project
// asset bridge only on a click, so a model never has to infer pixels from an ID.
export async function pinnedAttachment(node: GenerationCanvasNode, projectId: string, canvasId: string): Promise<Attachment> {
  if (isScriptDocumentNode(node)) return scriptNodeAttachment(node, projectId, canvasId)
  const input = buildNativeCanvasChatAttachment(node, { projectId, canvasId })
  if (!input) throw new Error('节点内容不可用，请重新拖入。')
  const { fileName, contentType, source } = input
  let url = input.url || ''
  let sizeBytes = input.sizeBytes
  if (input.content !== undefined || url.startsWith('data:image/') || url.startsWith('blob:')) {
    let content: string | Blob
    if (input.content !== undefined) content = input.content
    else {
      const response = await fetch(url)
      if (!response.ok) throw new Error('原图不可用，请重新添加。')
      content = await response.blob()
    }
    const file = new File([content], fileName, { type: typeof content === 'string' ? contentType : content.type || contentType })
    sizeBytes = file.size
    url = hostedAssetUrl(await importWorkbenchLocalAssetFile(file, undefined, { projectId }))
  } else if (/^https?:\/\//i.test(url)) {
    url = hostedAssetUrl(await importWorkbenchRemoteAssetUrl(url, fileName, { projectId }))
  }
  const attachment: Attachment = { id: crypto.randomUUID(), url, fileName, contentType, source, sizeBytes,
    kind: contentType.startsWith('image/') ? 'image' : 'file' }
  if (!canvasAttachmentInScope(attachment, projectId, canvasId)) throw new Error('引用的文件未保存在当前项目，请重新添加。')
  return attachment
}

export function expandAttachmentAction(action: CanvasAttachmentAction, files: Attachment[], nodes: readonly Node[], skillName?: string, byScene = false) {
  const nodeId = files.length === 1 ? files[0].source?.nodeId : undefined
  const node = nodeId ? nodes.find(item => item.id === nodeId) : undefined
  if (!files.length || nodeId && !node || !attachmentActions(files, node).includes(action))
    throw new Error('原附件或节点已变化，请重新添加后再试。')
  if (action === 'assets' && files.length !== 1) throw new Error('请为全剧资产库选择一份剧本。')
  if (action === 'storyboard' && !skillName) throw new Error('请先选择拆分镜用的 Skill。')
  const script = isScriptDocumentNode(node)
  if (script && files[0].url !== node?.meta?.scriptUrl) throw new Error('剧本原件已变化，请重新添加。')
  return attachmentActionPrompt(action, { nodeId: script ? undefined : nodeId, prompt: action === 'optimize' ? node?.prompt : undefined, skillName, byScene })
}
