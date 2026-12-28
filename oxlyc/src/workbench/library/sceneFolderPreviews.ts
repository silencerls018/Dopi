import type { DesktopBridge } from '../../desktop/bridge'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { selectScenePreviewImages, type ScenePreviewImage } from './scenePreviewSelection'

type AssetSource = Pick<DesktopBridge['assets'], 'list' | 'onUpdated'>
export type SceneFolders = Map<string, ScenePreviewImage[]>

/** Only keep the two fields used by scene thumbnails. Stop fetching as soon as this view is stale. */
async function readFolders(assets: AssetSource, projectId: string, stale: () => boolean) {
  const folders: SceneFolders = new Map()
  let cursor: string | null = null
  const visited = new Set<string>()
  do {
    const page = await assets.list({ projectId, cursor, limit: 500 })
    if (stale()) return
    for (const item of page.items) {
      if (item.projectId && item.projectId !== projectId) continue
      const { relativePath, url } = item.data
      if (typeof relativePath !== 'string' || typeof url !== 'string' || !url) continue
      const folder = relativePath.match(/^([^/\\]+)[/\\]images[/\\]/)?.[1]
      if (!folder) continue
      const images = folders.get(folder) ?? []
      images.push({ url, createdAt: Date.parse(item.createdAt) || 0 })
      folders.set(folder, images)
    }
    cursor = page.cursor
    if (cursor && visited.has(cursor)) throw new Error('Repeating scene asset cursor')
    if (cursor) visited.add(cursor)
  } while (cursor)
  return folders
}

/** Burst updates during a scan request one new scan, never parallel scans. */
export function watchSceneFolders(assets: AssetSource, projectId: string, publish: (folders: SceneFolders) => void) {
  let disposed = false
  let running = false
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function scan() {
    timer = undefined
    running = true
    dirty = false
    try {
      const next = await readFolders(assets, projectId, () => disposed || dirty)
      if (next && !disposed && !dirty) publish(next)
    } catch (error) {
      // Keep the last complete preview set (and the canvas results) on an I/O failure.
      if (!disposed && !dirty) console.warn('[ProjectLibrary] Could not refresh scene previews', error)
    } finally {
      running = false
      if (!disposed && dirty) schedule()
    }
  }
  function schedule() {
    dirty = true
    if (!running && timer === undefined) timer = setTimeout(() => void scan(), 80)
  }
  const unsubscribe = assets.onUpdated?.(event => {
    if (event.projectId === projectId && !disposed) schedule()
  })
  void scan()
  return () => {
    disposed = true
    if (timer !== undefined) clearTimeout(timer)
    unsubscribe?.()
  }
}

export function scenePreviewUrls(nodes: readonly GenerationCanvasNode[], folder?: readonly ScenePreviewImage[]) {
  const images = folder ? [...folder] : []
  const add = (result: GenerationCanvasNode['result']) => {
    if (result?.type === 'image' && typeof result.url === 'string' && result.url)
      images.push({ url: result.url, createdAt: Number(result.createdAt) || 0 })
  }
  for (const node of nodes) {
    add(node?.result)
    if (Array.isArray(node?.history)) for (const item of node.history) add(item)
  }
  return selectScenePreviewImages(images)
}
