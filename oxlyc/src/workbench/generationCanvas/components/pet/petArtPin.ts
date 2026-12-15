import { parseOxlycLocalAssetUrl } from '../../../../media/oxlycLocalAssetUrl'
import type { GenerationCanvasNode, GenerationNodeResult } from '../../model/generationCanvasTypes'
import { listNodeMediaResults } from '../../model/nodeResultLifecycle'
import type { Drawing } from './petPost'

// The paper book is shared, the illustration is private to one open canvas.
// Keep only an opaque node reference and a version checksum. No URLs, image
// bytes, titles, prompts, account fields or provider task identifiers.
export type PetArtPin = { nodeId: string; version: string }

export function artPinKey(projectId: string, canvasId: string, page: Drawing) {
  return projectId && canvasId ? 'oxlyc.canvas-pet.illustration.v1:' +
    JSON.stringify([projectId, canvasId, page.kind, page.variant]) : ''
}

export function readArtPin(key: string): PetArtPin | undefined {
  try {
    const raw = key && window.localStorage.getItem(key)
    if (!raw || raw.length > 1024) return
    const value = JSON.parse(raw)
    if (typeof value?.nodeId === 'string' && value.nodeId.length > 0 && value.nodeId.length <= 256 &&
        typeof value.version === 'string' && /^\d+:[a-f0-9]{16}$/.test(value.version)) {
      return { nodeId: value.nodeId, version: value.version }
    }
  } catch { /* Storage may be disabled or contain a damaged entry. */ }
}

export function saveArtPin(key: string, pin?: PetArtPin): boolean {
  if (!key) return false
  try {
    if (pin) window.localStorage.setItem(key, JSON.stringify({ nodeId: pin.nodeId, version: pin.version }))
    else window.localStorage.removeItem(key)
    return true
  } catch { return false }
}

function belongsTo(url: string | undefined, projectId: string) {
  return !url || !url.toLowerCase().startsWith('oxlyc-local://asset/') ||
    parseOxlycLocalAssetUrl(url)?.projectId === projectId
}

function version(projectId: string, result?: GenerationNodeResult): string | undefined {
  if (!projectId || !result?.id || result.type !== 'image' || !result.url ||
      result.downloadStatus === 'failed' || !Number.isSafeInteger(result.createdAt) || result.createdAt < 0 ||
      !belongsTo(result.url, projectId) || !belongsTo(result.thumbnailUrl, projectId)) return
  // Also distinguish an in-place replacement that reuses a provider's result ID.
  // This is an equality check only, never authorization for access to any file.
  let a = 2166136261, b = 5381
  for (const part of [result.id, '\0', result.url]) {
    for (let i = 0; i < part.length; i++) {
      a = Math.imul(a ^ part.charCodeAt(i), 16777619)
      b = Math.imul(b, 33) ^ part.charCodeAt(i)
    }
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0')
  return result.createdAt + ':' + hex(a) + hex(b)
}

export function makeArtPin(projectId: string, node?: GenerationCanvasNode): PetArtPin | undefined {
  if (node?.kind !== 'image' || !node.id || node.id.length > 256) return
  const identity = version(projectId, node.result)
  if (identity) return { nodeId: node.id, version: identity }
}

// Never substitute the newest image when the pinned version was deleted.
export function pinnedIllustration(projectId: string, pin: PetArtPin, node?: GenerationCanvasNode) {
  if (node?.id !== pin.nodeId || node.kind !== 'image') return
  return listNodeMediaResults(node).find(result =>
    pin.version.startsWith(result.createdAt + ':') && version(projectId, result) === pin.version)
}
