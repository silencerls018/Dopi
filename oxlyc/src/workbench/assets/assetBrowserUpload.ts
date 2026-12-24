import { hostedAssetUrl, importWorkbenchLocalAssetFile } from '../api/assetUploadApi'
import { dropKindFromFile } from '../generationCanvas/model/nodeAssetDrop'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { currentImportTarget, filterImportableMediaFiles } from '../generationCanvas/adapters/assetImportAdapter'
import { acceptedKindsForBrowserTab, type AssetBrowserTab } from './assetBrowserModel'
import { canvasNodeToAssetRefs, type AssetKind, type AssetRef } from './assetTypes'
import { saveAudioClassifications } from './audioClassifications'

export type AssetBrowserUploadResult = {
  uploadedCount: number
  reusedCount: number
  createdReferenceCount: number
  skippedDuplicateCount: number
  skippedTooLargeCount: number
  skippedTypeCount: number
  failedCount: number
}

type CategoryPlacement =
  | { categoryId: 'cast' | 'scene' | 'prop'; visualTag: 'character' | 'scene' | 'prop' }
  | { categoryId: 'audio'; audioTag: 'music' | 'voice' | 'sound' }

function categoryPlacement(tab: AssetBrowserTab): CategoryPlacement | null {
  if (tab === 'character') return { categoryId: 'cast', visualTag: 'character' }
  if (tab === 'scene') return { categoryId: 'scene', visualTag: 'scene' }
  if (tab === 'prop') return { categoryId: 'prop', visualTag: 'prop' }
  if (tab === 'music' || tab === 'voice' || tab === 'sound') return { categoryId: 'audio', audioTag: tab }
  return null
}

function normalizedFileName(value: string): string {
  return String(value || '').trim().replace(/\\/g, '/').split('/').pop()?.toLocaleLowerCase() || ''
}

export function findReusableProjectAsset(
  file: Pick<File, 'name' | 'size'>,
  kind: AssetKind,
  projectAssets: readonly AssetRef[],
): AssetRef | null {
  const name = normalizedFileName(file.name)
  return projectAssets.find((asset) => (
    asset.kind === kind &&
    normalizedFileName(asset.name) === name &&
    typeof asset.size === 'number' && asset.size === file.size
  )) ?? null
}

async function sameFileContents(file: File, stream: ReadableStream<Uint8Array>): Promise<boolean> {
  const reader = stream.getReader()
  let offset = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return offset === file.size
      if (offset + value.length > file.size) return false
      const bytes = new Uint8Array(await file.slice(offset, offset + value.length).arrayBuffer())
      if (!bytes.every((byte, index) => byte === value[index])) return false
      offset += value.length
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

async function matchesStoredFile(file: File, url: string): Promise<boolean> {
  try {
    const response = await fetch(url)
    return Boolean(response.ok && response.body && await sameFileContents(file, response.body))
  } catch { return false }
}

export async function filterBrowserUploadFiles(files: File[], tab: AssetBrowserTab, allowedKinds?: readonly AssetKind[]): Promise<{
  files: Array<{ file: File; kind: AssetKind }>
  skippedDuplicateCount: number
  skippedTooLargeCount: number
  skippedTypeCount: number
}> {
  const filtered = filterImportableMediaFiles(files)
  const allowed = allowedKinds?.length ? new Set(allowedKinds) : null
  const accepted = new Set(acceptedKindsForBrowserTab(tab).filter((kind) => !allowed || allowed.has(kind)))
  const typed = filtered.files.flatMap((file) => {
    const kind = dropKindFromFile(file)
    return kind && accepted.has(kind) ? [{ file, kind }] : []
  })
  const distinct = []
  const byNameAndSize = new Map<string, File[]>()
  for (const item of typed) {
    const key = JSON.stringify([item.file.name, item.file.size, item.kind])
    const candidates = byNameAndSize.get(key) || []
    let duplicate = false
    for (const other of candidates) {
      if (await sameFileContents(item.file, other.stream()).catch(() => false)) { duplicate = true; break }
    }
    if (duplicate) continue
    candidates.push(item.file)
    byNameAndSize.set(key, candidates)
    distinct.push(item)
  }
  return {
    files: distinct,
    skippedDuplicateCount: filtered.skippedDuplicateCount + typed.length - distinct.length,
    skippedTooLargeCount: filtered.skippedTooLargeCount,
    skippedTypeCount: files.length - typed.length - filtered.skippedDuplicateCount - filtered.skippedTooLargeCount,
  }
}

function placementMatches(asset: AssetRef, placement: CategoryPlacement): boolean {
  if ('visualTag' in placement) return asset.kind === 'image' && asset.semanticTag === placement.visualTag
  return asset.kind === 'audio' && asset.audioTag === placement.audioTag
}

function ensureCategoryReference(asset: AssetRef, tab: AssetBrowserTab): boolean {
  const placement = categoryPlacement(tab)
  if (!placement || !asset.renderUrl) return false
  const store = useGenerationCanvasStore.getState()
  const existingNode = store.nodes.find((node) => (
    (node.categoryId || 'shots') === placement.categoryId &&
    canvasNodeToAssetRefs(node).some((candidate) => candidate.renderUrl === asset.renderUrl)
  ))
  if (existingNode) {
    const currentAsset = canvasNodeToAssetRefs(existingNode).find((candidate) => candidate.renderUrl === asset.renderUrl)
    if (currentAsset && !placementMatches(currentAsset, placement)) {
      const meta = 'visualTag' in placement
        ? { ...(existingNode.meta || {}), visualTag: placement.visualTag, visualTagSource: 'category-default' }
        : { ...(existingNode.meta || {}), audioTag: placement.audioTag }
      store.updateNode(existingNode.id, { meta })
    }
    return false
  }

  const meta = 'visualTag' in placement
    ? { source: 'asset-browser-upload', visualTag: placement.visualTag, visualTagSource: 'category-default' }
    : { source: 'asset-browser-upload', audioTag: placement.audioTag }
  const node = store.addNode({
    kind: asset.kind === 'audio' ? 'audio' : 'asset',
    title: asset.name.replace(/\.[^.]+$/, '') || asset.name,
    prompt: '',
    categoryId: placement.categoryId,
    select: false,
    meta,
  })
  const createdAt = asset.createdAt ? Date.parse(asset.createdAt) || Date.now() : Date.now()
  const result = {
    id: `asset-browser-${node.id}-${createdAt}`,
    type: asset.kind,
    url: asset.renderUrl,
    createdAt,
  }
  useGenerationCanvasStore.getState().updateNode(node.id, { result, history: [result], status: 'success' })
  return true
}

export async function uploadAssetsForBrowserTab(
  inputFiles: File[],
  options: { tab: AssetBrowserTab; projectId: string; projectAssets: readonly AssetRef[]; allowedKinds?: readonly AssetKind[] },
): Promise<AssetBrowserUploadResult> {
  const target = currentImportTarget()
  const filtered = await filterBrowserUploadFiles(inputFiles, options.tab, options.allowedKinds)
  let uploadedCount = 0
  let reusedCount = 0
  let createdReferenceCount = 0
  let failedCount = 0

  for (const { file, kind } of filtered.files) {
    try {
      let asset = findReusableProjectAsset(file, kind, options.projectAssets)
      if (asset?.renderUrl.includes('/.oxlyc/media/') && !await matchesStoredFile(file, asset.renderUrl)) asset = null
      if (asset) {
        reusedCount += 1
      } else {
        const imported = await importWorkbenchLocalAssetFile(file, file.name, { projectId: options.projectId })
        const renderUrl = hostedAssetUrl(imported)
        if (!renderUrl) throw new Error('imported asset has no local url')
        asset = {
          id: imported.id,
          kind,
          name: imported.name || file.name,
          size: file.size,
          createdAt: imported.createdAt,
          updatedAt: imported.updatedAt,
          renderUrl,
          source: 'project',
          origin: { source: 'project', projectId: options.projectId, relativePath: String(imported.data.relativePath || '') },
        }
        uploadedCount += 1
      }
      if (asset.kind === 'audio' && (options.tab === 'music' || options.tab === 'voice' || options.tab === 'sound')) {
        await saveAudioClassifications(options.projectId, [asset], options.tab)
      }
      // The import is project-scoped. A newly opened scene must never receive its canvas reference.
      if (target.isCurrent() && (!target.projectId || target.projectId === options.projectId) &&
        ensureCategoryReference(asset, options.tab)) createdReferenceCount += 1
    } catch (error) {
      failedCount += 1
      console.error('asset browser upload failed', error)
    }
  }

  return {
    uploadedCount,
    reusedCount,
    createdReferenceCount,
    skippedDuplicateCount: filtered.skippedDuplicateCount,
    skippedTooLargeCount: filtered.skippedTooLargeCount,
    skippedTypeCount: filtered.skippedTypeCount,
    failedCount,
  }
}
