import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'

// Display older projects without rewriting their node kind, result history, or pending task records.
export function legacyFileView(node: GenerationCanvasNode): GenerationCanvasNode {
  const source = node.result
  let result: GenerationNodeResult | undefined = source
  if (!source?.url) {
    if (source?.providerUrl) {
      result = { ...source, url: source.providerUrl }
    } else if (node.kind === 'panorama' && typeof node.meta?.imageUrl === 'string' && node.meta.imageUrl) {
      result = { id: node.id, type: 'image', url: node.meta.imageUrl, createdAt: node.createdAt ?? 0 }
    } else {
      result = node.history?.find((item) => item.url && item.type === (node.kind === 'panorama' ? 'image' : 'model3d'))
    }
  }
  // Stale failure/progress overlays must not offer another generation or cover a usable file.
  const status = result?.url ? 'success' : 'idle'
  return result === source && node.status === status ? node : { ...node, result, status }
}

export function legacyModelDownloadName(url: string, assetName: string | undefined, title: string): string {
  const base = assetName?.trim() || title.trim() || 'model'
  const extension = /\.(?:glb|gltf|obj)$/i
  if (extension.test(base)) return base
  return base + (url.split(/[?#]/, 1)[0].match(extension)?.[0] || '.glb')
}
