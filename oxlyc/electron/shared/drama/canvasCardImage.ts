import { isBlockingDiagram } from '../blockingLineArt'
import { parseOxlycLocalAssetUrl } from '../oxlycLocalAssetUrl'
import { ShotReferenceError } from '../shotReferenceError'
import { parseDramaCardReference } from './cardReference'

const normalizedName = (value: string) => value.normalize('NFKC').trim().toLowerCase()
const imageNodeKinds = new Set(['image', 'asset', 'character', 'scene', 'keyframe', 'panorama', 'scene3d', 'model3d'])

export function currentCanvasImageMatches(name: string, title: string, url: string): boolean {
  return !!url && !!name.trim() && !parseDramaCardReference(url) && normalizedName(title) === normalizedName(name)
}

export function referenceFileKey(kind: string, url: string): string {
  const local = parseOxlycLocalAssetUrl(url)
  return JSON.stringify([kind, local ? [local.projectId, local.relativePath] : url])
}

export function isBlockingReference(name: string): boolean {
  return /^(?:站位(?:图)?|blocking)(?:[-_ ]\d+)?(?:\.(?:png|jpe?g|webp|avif))?$/iu.test(name.trim())
}

export function savedCardImageBinding(projectId: string, assetId: string, bindings: unknown) {
  if (!Array.isArray(bindings)) return
  for (const row of bindings) {
    if (!row || (row.id !== assetId && row.replacesCardId !== assetId) || typeof row.imageUrl !== 'string') continue
    const imageUrl = row.imageUrl.trim()
    if (parseDramaCardReference(imageUrl)) continue
    if (!/^(?:https?:\/\/|file:\/\/\/)/i.test(imageUrl) && parseOxlycLocalAssetUrl(imageUrl)?.projectId !== projectId) continue
    return { imageUrl, nodeId: typeof row.nodeId === 'string' ? row.nodeId : undefined,
      canvasId: typeof row.canvasId === 'string' ? row.canvasId : undefined }
  }
}

type CardCanvasNode = { id: string; title: string; kind: string; result?: unknown; meta?: Record<string, unknown> }

/** Sibling canvas reads cross IPC. A reference needs its identity, media and ownership flags only. */
export function compactCardCanvasNode(node: CardCanvasNode): CardCanvasNode {
  const compact: CardCanvasNode = { id: node.id, title: node.title, kind: node.kind }
  const result = node.result as { type?: unknown; url?: unknown } | undefined
  if (typeof result?.type === 'string' || typeof result?.url === 'string') compact.result = {
    ...(typeof result?.type === 'string' && { type: result.type }), ...(typeof result?.url === 'string' && { url: result.url }),
  }
  const meta = node.meta
  if (meta?.classificationMirrorOf || meta?.projectReferenceProxy) compact.meta = {
    classificationMirrorOf: !!meta.classificationMirrorOf, projectReferenceProxy: !!meta.projectReferenceProxy,
  }
  else if (meta && isBlockingDiagram(meta)) compact.meta = Object.fromEntries(
    ['blockingForVideoNodeId', 'sceneDraftKey', 'sceneBlockingSceneId', 'sceneBlockingSlot']
      .filter(key => typeof meta[key] === 'string').map(key => [key, meta[key]]))
  for (const key of ['assetId', 'dramaAssetId']) {
    if (typeof meta?.[key] === 'string') (compact.meta ??= {})[key] = meta[key]
  }
  return compact
}

export type CanvasCardScope = {
  nodes: readonly CardCanvasNode[]
  edges?: readonly { source: string; target: string }[]
  canvasId?: string
  otherCanvases?: readonly { id?: string; nodes: readonly CardCanvasNode[] }[]
  targetId: string
  targetMeta?: Record<string, unknown>
  diagramUrls?: readonly string[]
  videoAssetBindings?: unknown
}

/** null reserves an unfinished local asset's name. undefined permits a published card fallback. */
export function resolveCanvasCardImage(projectId: string, name: string, scope: CanvasCardScope): string | null | undefined {
  if (isBlockingReference(name) || /^分镜(?:图)?$/u.test(name.trim())) return
  const wanted = normalizedName(name)
  const files = new Map<string, string>()
  let awaitingImage = false
  function collect(nodes: readonly CardCanvasNode[], local: boolean) {
    for (const node of nodes) {
      if (local && (node.id === scope.targetId || scope.diagramUrls?.includes(node.id))) continue
      if (typeof node.title !== 'string' || normalizedName(node.title) !== wanted || node.meta?.projectReferenceProxy || isBlockingDiagram(node.meta)) continue
      const result = node.result as { type?: string; url?: string } | undefined
      if (result?.type ? result.type !== 'image' : !imageNodeKinds.has(node.kind)) continue
      const url = typeof result?.url === 'string' ? result.url.trim() : ''
      if (!url || parseDramaCardReference(url)) {
        if (local && !node.meta?.classificationMirrorOf) awaitingImage = true
        continue
      }
      if (scope.diagramUrls?.includes(url) || url.startsWith('oxlyc-local:') && parseOxlycLocalAssetUrl(url)?.projectId !== projectId) continue
      const key = referenceFileKey('image', url)
      if (!files.has(key) || !node.meta?.classificationMirrorOf) files.set(key, url)
    }
  }
  collect(scope.nodes, true)
  if (files.size > 1) throw new ShotReferenceError(`当前子画布有多张名为「${name}」的图片，请先在视频节点的智能引用中选择一张，再生成视频。`)
  if (files.size) return files.values().next().value
  if (awaitingImage) return null
  for (const canvas of scope.otherCanvases ?? []) collect(canvas.nodes, false)
  if (files.size > 1) throw new ShotReferenceError(`其他子画布有多张名为「${name}」的图片，请在视频节点中选择要引用的那张。`)
  return files.values().next().value
}
