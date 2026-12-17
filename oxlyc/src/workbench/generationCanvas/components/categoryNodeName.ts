import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

// Imported generators often use an account number, an English prompt and a
// UUID for a filename. Older imports can have the UUID cut off mid-segment.
const generatedSlug = /^u\d{5,}[_-].+[_-][a-f0-9]{8}-[a-f0-9]{4}-/i
const opaqueId = /^(?:[a-f0-9]{24,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})(?:\.[a-z0-9]{2,5})?$/i

/** Display only. The actual title remains the prompt lookup key and hover text. */
export function categoryNodeName(node: Pick<GenerationCanvasNode, 'title' | 'meta' | 'result'>): string {
  const title = node.title?.trim()
  if (title && node.meta?.canvasTitleOverride === true) return title
  for (const value of [title, node.meta?.dramaDisplayName, node.result?.assetName]) {
    const name = typeof value === 'string' ? value.trim() : ''
    if (name && !generatedSlug.test(name) && !opaqueId.test(name)) return name
  }
  return ''
}
