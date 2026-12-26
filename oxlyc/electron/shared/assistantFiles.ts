import { MEDIA_TYPES } from '../assets/mediaTypes'

export const CANVAS_DELIVER_FILE_TOOL = 'oxlyc_deliver_file'
export const CANVAS_DELIVER_FILE_METHOD = 'canvas.deliverFile'
export const CANVAS_PROCESS_VIDEO_TOOL = 'oxlyc_process_video'
export const CANVAS_PROCESS_VIDEO_METHOD = 'canvas.processVideo'
export const CANVAS_FILE_PREFIX = './exports/画布助手/'
export const PENDING_FILE_REPLY = '文件尚未保存。请在草稿卡上点击“保存到项目”。'
export const CANVAS_FILE_EXTENSIONS = ['srt', 'vtt', 'ass', 'ssa', 'txt', 'md', 'json', 'csv', 'tsv'] as const

/** Store only the leaf returned by the host, never a model-supplied path. */
export function isCanvasDeliveryFileName(value: unknown, numbered = false): value is string {
  return isDeliveryName(value, numbered, CANVAS_FILE_EXTENSIONS)
}

export function isCanvasArchiveName(value: unknown, numbered = false): value is string {
  return isDeliveryName(value, numbered, ['zip'])
}

export function isCanvasVideoFileName(value: unknown): value is string {
  return isDeliveryName(value, true, ['mp4'])
}

function isDeliveryName(value: unknown, numbered: boolean, allowed: readonly string[]) {
  const maxBytes = numbered ? 208 : 200
  if (typeof value !== 'string' || value.length > maxBytes || value !== value.trim() || value.startsWith('.') ||
      /[<>:"/\\|?*\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *\./iu.test(value)) return false
  const dot = value.lastIndexOf('.')
  return dot > 0 && allowed.includes(value.slice(dot + 1).toLowerCase())
    && new TextEncoder().encode(value).length <= maxBytes
}

// Only hand ordinary documents and media to the operating system's default app.
const documentExtensions = new Set([
  ...MEDIA_TYPES.filter(({ ext, kind }) => ext !== '.svg' && kind !== 'model3d').map(({ ext }) => ext),
  '.pptx', '.rtf', '.zip', ...CANVAS_FILE_EXTENSIONS.map(ext => '.' + ext),
])

export function isAssistantDocumentPath(value: string): boolean {
  const name = value.split(/[\\/]/).pop() || ''
  const dot = name.lastIndexOf('.')
  return dot > 0 && documentExtensions.has(name.slice(dot).toLowerCase())
}

// Image formats decoded by Chromium's <img>. Other documents can still open in the default app.
export function isAssistantImagePath(value: string): boolean {
  return /[^\\/]\.(?:png|jpe?g|webp|gif|avif|bmp|ico)$/i.test(value)
}

export type AssistantFileRequest = { projectId: string; path: string; action: 'open' | 'reveal' | 'preview' }
export type AssistantFileResult = { ok: boolean; url?: string }

// Only this display descriptor may enter conversation history. File contents
// stay in the main process until the user saves or the draft expires.
export type PendingAssistantFile = {
  id: string
  projectId: string
  canvasId: string
  fileName: string
  bytes: number
  expiresAt: number
}
export type PendingAssistantFileRequest = Pick<PendingAssistantFile, 'id' | 'projectId' | 'canvasId' | 'fileName'> & {
  threadId: string
  action: 'check' | 'save'
}
export type PendingAssistantFileResult =
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'saved'; fileName: string; bytes: number }
  | { status: 'error'; message: string }
