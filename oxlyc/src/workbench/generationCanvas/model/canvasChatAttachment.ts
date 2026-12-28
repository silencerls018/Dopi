import type { GenerationCanvasNode, GenerationResultType } from './generationCanvasTypes'
import { parseOxlycLocalAssetUrl } from '../../../media/oxlycLocalAssetUrl'
import { isScriptDocumentNode, scriptFormat } from './scriptDocument'
import { canvasNodeText } from '../../../../electron/capabilityCore/canvasNodeText'

export type CanvasChatAttachment = {
  fileName: string
  contentType: string
  sizeBytes?: number
  source?: { projectId: string; canvasId: string; nodeId: string }
  /** Ephemeral recipient identity for a connection-drop receipt, never sent to the model. */
  draftScope?: string
} & ({ content: string; url?: never } | { url: string; content?: never })

const MEDIA_DEFAULTS: Partial<Record<GenerationResultType, { extension: string; contentType: string }>> = {
  image: { extension: 'png', contentType: 'image/png' },
  video: { extension: 'mp4', contentType: 'video/mp4' },
  audio: { extension: 'mp3', contentType: 'audio/mpeg' },
}

/** Native agents can inspect an unfinished node's authored prompt without generating it. */
export function buildNativeCanvasChatAttachment(node: GenerationCanvasNode | undefined, scope: { projectId: string; canvasId: string }): CanvasChatAttachment | null {
  if (!node || !scope.projectId || !scope.canvasId) return null
  const source = { ...scope, nodeId: node.id }
  const output = buildCanvasChatAttachment(node)
  if (isScriptDocumentNode(node) && (!output?.url || parseOxlycLocalAssetUrl(output.url)?.projectId !== scope.projectId)) return null
  if (output) return { ...output, source }
  return { source, fileName: `${node.title || '画布节点'}.md`, contentType: 'text/markdown',
    content: [`# ${node.title || '画布节点'}`, `节点 ID：${node.id}`, `类型：${node.kind}`, '', '## 用户输入', canvasNodeText(node) || '（尚未填写）'].join('\n') }
}

const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  m4v: 'video/x-m4v',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  opus: 'audio/opus',
}

function fileNameFromUrl(url: string): string {
  const raw = url.split(/[?#]/, 1)[0].split('/').pop() || ''
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

function extensionOf(fileName: string): string {
  return /\.([a-z0-9]+)$/i.exec(fileName.trim())?.[1]?.toLowerCase() || ''
}

function stringMeta(node: GenerationCanvasNode, key: string): string {
  const value = node.meta?.[key]
  return typeof value === 'string' ? value.trim() : ''
}

/** Converts a requested node output into a file. Port connections use the live node instead. */
export function buildCanvasChatAttachment(node: GenerationCanvasNode | undefined): CanvasChatAttachment | null {
  if (!node) return null
  if (isScriptDocumentNode(node)) {
    const url = stringMeta(node, 'scriptUrl')
    const fileName = stringMeta(node, 'fileName')
    const sizeBytes = node.meta?.scriptSizeBytes
    if (!parseOxlycLocalAssetUrl(url) || !scriptFormat({ name: fileName })) return null
    return { url, fileName, contentType: 'application/octet-stream', sizeBytes: typeof sizeBytes === 'number' ? sizeBytes : undefined }
  }
  if (node.kind === 'text') {
    const content = canvasNodeText(node)
    if (!content.trim()) return null
    const metaName = stringMeta(node, 'fileName')
    return {
      fileName: /\.md(?:own)?$/i.test(metaName) ? metaName : `${node.title || '提示词全文'}.md`,
      contentType: 'text/markdown',
      content,
    }
  }

  const result = node.result
  const defaults = result ? MEDIA_DEFAULTS[result.type] : undefined
  const url = result?.url?.trim() || ''
  if (!defaults || !url) return null

  const metaName = stringMeta(node, 'fileName')
  const candidate = metaName || fileNameFromUrl(url) || node.title.trim()
  const extension = extensionOf(candidate) || defaults.extension
  const fileName = extensionOf(candidate) ? candidate : `${candidate || '附件'}.${extension}`
  const metaContentType = stringMeta(node, 'contentType') || stringMeta(node, 'mimeType')
  return {
    fileName,
    contentType: metaContentType || MIME_BY_EXTENSION[extension] || defaults.contentType,
    url,
  }
}
