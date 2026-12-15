import { MEDIA_TYPES } from '../assets/mediaTypes'

// Only hand ordinary documents and media to the operating system's default app.
const documentExtensions = new Set([
  ...MEDIA_TYPES.filter(({ ext, kind }) => ext !== '.svg' && kind !== 'model3d').map(({ ext }) => ext),
  '.pptx', '.rtf', '.tsv', '.srt', '.vtt',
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
