import { MEDIA_TYPES } from '../assets/mediaTypes'

export const CANVAS_DELIVER_FILE_TOOL = 'oxlyc_deliver_file'
export const CANVAS_DELIVER_FILE_METHOD = 'canvas.deliverFile'
export const CANVAS_FILE_PREFIX = './exports/画布助手/'
export const CANVAS_FILE_EXTENSIONS = ['srt', 'vtt', 'ass', 'ssa', 'txt', 'md', 'json', 'csv', 'tsv'] as const

/** Store only the leaf returned by the host, never a model-supplied path. */
export function isCanvasDeliveryFileName(value: unknown, numbered = false): value is string {
  const maxBytes = numbered ? 208 : 200
  if (typeof value !== 'string' || value.length > maxBytes || value !== value.trim() || value.startsWith('.') ||
      /[<>:"/\\|?*\p{Cc}\p{Cs}\p{Bidi_Control}\p{Zl}\p{Zp}]/u.test(value) ||
      /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³]) *\./iu.test(value)) return false
  const dot = value.lastIndexOf('.')
  return dot > 0 && CANVAS_FILE_EXTENSIONS.some(ext => ext === value.slice(dot + 1).toLowerCase())
    && new TextEncoder().encode(value).length <= maxBytes
}

// Only hand ordinary documents and media to the operating system's default app.
const documentExtensions = new Set([
  ...MEDIA_TYPES.filter(({ ext, kind }) => ext !== '.svg' && kind !== 'model3d').map(({ ext }) => ext),
  '.pptx', '.rtf', ...CANVAS_FILE_EXTENSIONS.map(ext => '.' + ext),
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
