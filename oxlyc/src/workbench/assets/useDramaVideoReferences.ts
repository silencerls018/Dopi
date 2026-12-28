import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { createAsyncResourceCache } from '../common/asyncResourceCache'
import { scheduleAfterWindowReturn } from '../common/scheduleAfterWindowReturn'
import { getLibrarySession } from '../dramaAssets/librarySession'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useCurrentProjectAssets } from './useAllProjectAssets'
import type { AssetRef } from './assetTypes'
import type { DramaDirectoryState, DramaVideoAsset, RemovedDramaAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { createDramaVideoLookup } from '../../../electron/shared/drama/videoReferenceLookup'
import { sceneCharacterLooks } from '../project/videoAssetCatalog'

const empty: AssetRef[] = []
const emptyCards: DramaVideoAsset[] = []
const emptyRemoved: RemovedDramaAsset[] = []
const cache = createAsyncResourceCache<(DramaDirectoryState & { assets: AssetRef[] }) | null>(null)
type DirectoryWatcher = { count: number; stop: () => void; onFirstBoard?: () => void }
const watchers = new Map<string, DirectoryWatcher>()

// Only join an existing directory refresh. Its focus handler defers the read
// until after paint, so the order of the two focus listeners doesn't matter.
export function checkForFirstBoardOnReturn(projectId: string, onFound: () => void): boolean {
  const entry = watchers.get(projectId)
  if (!entry || !getDesktopBridge()?.dramaAssets?.videoReferenceState) return false
  entry.onFirstBoard = onFound
  return true
}

async function readDirectory(projectId: string, entry: DirectoryWatcher) {
  const api = getDesktopBridge()?.dramaAssets
  const onFound = entry.onFirstBoard
  const read = async () => await api?.videoLibraryState?.(projectId) ??
    { cards: await api?.videoAssetDirectory?.(projectId) ?? emptyCards, removed: emptyRemoved }
  if (!onFound) return read()
  entry.onFirstBoard = undefined
  let mayHaveBoard = true
  try {
    const state = await api?.videoReferenceState?.(projectId)
    if (!state) return read()
    mayHaveBoard = state.mayHaveShotBoard
    return { cards: state.cards, removed: state.removed ?? emptyRemoved }
  } finally {
    // Directory failures must not prevent the independent board sync.
    if (mayHaveBoard && watchers.get(projectId) === entry) onFound()
  }
}

export function dramaReferenceAssets(projectId: string, rows: readonly DramaVideoAsset[]): AssetRef[] {
  const baseById = new Map(rows.filter(row => !row.sourceAssetId && !row.imageUrl).map(row => [row.id, row]))
  return rows.flatMap(card => {
    if (!card.imageUrl) return []
    const local = parseOxlycLocalAssetUrl(card.imageUrl)
    if (local && local.projectId !== projectId) return []
    const base = card.sourceAssetId && baseById.get(card.sourceAssetId)
    return [{ id: 'drama-video:' + card.id, name: card.name, kind: 'image', renderUrl: card.imageUrl,
      source: 'project', origin: { source: 'project', projectId, relativePath: local?.relativePath || '' },
      dramaAsset: base ? { ...card, reservedBaseAliases: [base.name, ...base.aliases] } : card, semanticTag: card.category }]
  })
}

export function watchVideoReferenceDirectory(projectId: string, notify: () => void) {
  if (!projectId) return () => {}
  const detach = cache.subscribe(projectId, notify)
  let entry = watchers.get(projectId)
  if (!entry) {
    const load = async () => {
      const { cards, removed } = await readDirectory(projectId, watcher)
      // IPC returns new objects even when every published version is unchanged.
      const previous = cache.read(projectId).data
      if (previous && previous.cards.length === cards.length && JSON.stringify(previous.removed) === JSON.stringify(removed) &&
        cards.every((card, i) => card.id === previous.cards[i].id && JSON.stringify(card) === JSON.stringify(previous.cards[i]))) {
        return previous
      }
      return { assets: dramaReferenceAssets(projectId, cards), cards, removed }
    }
    let timer: ReturnType<typeof setTimeout>
    let cancelFocus: (() => void) | undefined
    const refresh = () => {
      cancelFocus?.()
      clearTimeout(timer)
      timer = setTimeout(() => { void cache.load(projectId, load, true) }, 75)
    }
    const onFocus = () => {
      cancelFocus?.()
      cancelFocus = scheduleAfterWindowReturn(refresh)
    }
    const unwatch = getLibrarySession(projectId).subscribe(refresh)
    window.addEventListener('focus', onFocus)
    const watcher: DirectoryWatcher = { count: 0, stop: () => { cancelFocus?.(); clearTimeout(timer); unwatch(); window.removeEventListener('focus', onFocus) } }
    entry = watcher
    watchers.set(projectId, entry)
    void cache.load(projectId, load, true)
  }
  entry.count++
  return () => {
    detach()
    if (--entry.count === 0) { entry.stop(); watchers.delete(projectId) }
  }
}

export function useDramaVideoReferences(projectId?: string | null) {
  const key = projectId || ''
  const subscribe = React.useCallback((cb: () => void) => watchVideoReferenceDirectory(key, cb), [key])
  const state = React.useSyncExternalStore(subscribe, () => cache.read(key), () => cache.read(key))
  return { assets: state.data?.assets ?? empty, cards: state.data?.cards ?? emptyCards, loading: !!key && (state.loading || (!state.data && !state.error)),
    removed: state.data?.removed ?? emptyRemoved,
    // Display the last successful result during a background refresh, never infer absence from an initial load or a failed read.
    hasSnapshot: !!state.data && !state.error,
    checked: !key || (!!state.data && !state.error && !state.loading) }
}

/** Same file can have a raw project filename and several distinct published character/look names. */
export function withDramaVideoReferences(assets: AssetRef[], references: readonly AssetRef[]) {
  if (!references.length) return assets
  const namedUrls = new Set(references.map(asset => asset.renderUrl))
  const lookup = createDramaVideoLookup(references.flatMap(ref => ref.dramaAsset || []))
  const localNames = new Set<string>()
  const projectFiles = new Map<string, AssetRef>()
  const originals = assets.flatMap(asset => {
    if (!namedUrls.has(asset.renderUrl)) return [asset]
    if (asset.source !== 'canvas') {
      projectFiles.set(asset.renderUrl, asset)
      return []
    }
    const match = lookup({ title: asset.name, result: { url: asset.renderUrl }, meta: {
      dramaAssetId: asset.dramaSource?.id, dramaDisplayName: asset.dramaSource?.displayName,
      canvasTitleOverride: asset.dramaSource?.canvasTitleOverride,
    } })
    if (!match) return [asset]
    if (match.name === match.card.name) localNames.add(match.card.id)
    return [{ ...asset, name: match.name, dramaAsset: { ...match.card, aliases: match.aliases } }]
  })
  // Named roles replace raw files in the picker, but their import dates still belong to the files.
  const named = references.filter(ref => !localNames.has(ref.dramaAsset!.id)).map(ref => {
    const file = projectFiles.get(ref.renderUrl)
    return file ? { ...ref, createdAt: file.createdAt, updatedAt: file.updatedAt } : ref
  })
  return [...named, ...originals]
}

export function useCurrentVideoReferenceAssets(enabled = true) {
  const pool = useCurrentProjectAssets()
  const projectId = useProjectCanvasStore(state => state.projectId)
  const directory = useDramaVideoReferences(enabled ? projectId : null)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const canvasName = useProjectCanvasStore(state => state.canvases.find(canvas => canvas.id === state.activeCanvasId)?.name ?? '')
  const sceneLooks = React.useMemo(() => sceneCharacterLooks(directory.cards, canvasId, canvasName), [directory.cards, canvasName, canvasId])
  const assets = React.useMemo(() => withDramaVideoReferences(pool.assets, directory.assets), [pool.assets, directory.assets])
  // Linking needs the published identities even when the picker is displaying an existing canvas copy.
  const linkAssets = React.useMemo(() => [...directory.assets, ...assets.filter(asset => !asset.dramaAsset)], [assets, directory.assets])
  return { ...pool, assets, linkAssets, sceneLooks, loading: pool.loading || directory.loading, directoryChecked: directory.checked }
}
