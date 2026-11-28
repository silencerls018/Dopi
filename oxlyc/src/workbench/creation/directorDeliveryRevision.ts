import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'

/** Local dirty tracking only; this is not an authentication/content-integrity hash. */
export function deliveryFingerprint(value: string): string {
  let a = 2166136261
  let b = 5381
  for (let i = 0; i < value.length; i++) {
    a = Math.imul(a ^ value.charCodeAt(i), 16777619)
    b = Math.imul(b, 33) ^ value.charCodeAt(i)
  }
  return `${value.length}:${a >>> 0}:${b >>> 0}`
}

export function deliverySourceMeta(prompt: string, contentJson?: GenerationCanvasNode['contentJson']) {
  return {
    directorPromptSourceHash: deliveryFingerprint(prompt),
    directorPromptLatestSourceHash: deliveryFingerprint(prompt),
    directorPromptSourceContentHash: contentJson ? deliveryFingerprint(JSON.stringify(contentJson)) : undefined,
    directorPromptUpdateAvailable: false,
  }
}

export function canRefreshDelivery(node: GenerationCanvasNode): boolean {
  if (node.locked || (node.status && node.status !== 'idle') || node.result || node.history?.length || node.runs?.length) return false
  if (node.meta?.directorPromptSourceHash !== deliveryFingerprint(node.prompt || '')) return false
  return !node.contentJson || node.meta?.directorPromptSourceContentHash === deliveryFingerprint(JSON.stringify(node.contentJson))
}
