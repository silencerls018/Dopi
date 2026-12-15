import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { createAsyncResourceCache } from '../common/asyncResourceCache'
import { getLibrarySession } from '../dramaAssets/librarySession'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useCurrentProjectAssets } from './useAllProjectAssets'
import type { AssetRef } from './assetTypes'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import { createDramaVideoLookup } from '../../../electron/shared/drama/videoReferenceLookup'
import { sceneCharacterLooks } from '../project/videoAssetCatalog'

const empty: AssetRef[] = []
const emptyCards: DramaVideoAsset[] = []
const cache = createAsyncResourceCache<{ assets: AssetRef[]; cards: DramaVideoAsset[] } | null>(null)
const watchers = new Map<string, { count: number; stop: () => void }>()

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

function watch(projectId: string, notify: () => void) {
  if (!projectId) return () => {}
  const detach = cache.subscribe(projectId, notify)
  let entry = watchers.get(projectId)
  if (!entry) {
    const load = async () => {
      const cards = await getDesktopBridge()?.dramaAssets?.videoAssetDirectory?.(projectId) ?? []
      return { assets: dramaReferenceAssets(projectId, cards), cards }
    }
    let timer: ReturnType<typeof setTimeout>
    const refresh = () => {
      clearTimeout(timer)
      timer = setTimeout(() => { void cache.load(projectId, load, true) }, 75)
    }
    const unwatch = getLibrarySession(projectId).subscribe(refresh)
    window.addEventListener('focus', refresh)
    entry = { count: 0, stop: () => { clearTimeout(timer); unwatch(); window.removeEventListener('focus', refresh) } }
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
  const subscribe = React.useCallback((cb: () => void) => watch(key, cb), [key])
  const state = React.useSyncExternalStore(subscribe, () => cache.read(key))
  return { assets: state.data?.assets ?? empty, cards: state.data?.cards ?? emptyCards, loading: !!key && (state.loading || (!state.data && !state.error)),
    checked: !key || (!!state.data && !state.error && !state.loading) }
}

/** Same file can have a raw project filename and several distinct published character/look names. */
export function withDramaVideoReferences(assets: AssetRef[], references: readonly AssetRef[]) {
  if (!references.length) return assets
  const namedUrls = new Set(references.map(asset => asset.renderUrl))
  const lookup = createDramaVideoLookup(references.flatMap(ref => ref.dramaAsset || []))
  const localNames = new Set<string>()
  const originals = assets.flatMap(asset => {
    if (!namedUrls.has(asset.renderUrl)) return [asset]
    if (asset.source !== 'canvas') return []
    const match = lookup({ title: asset.name, result: { url: asset.renderUrl }, meta: {
      dramaAssetId: asset.dramaSource?.id, dramaDisplayName: asset.dramaSource?.displayName,
      canvasTitleOverride: asset.dramaSource?.canvasTitleOverride,
    } })
    if (!match) return [asset]
    if (match.name === match.card.name) localNames.add(match.card.id)
    return [{ ...asset, name: match.name, dramaAsset: { ...match.card, aliases: match.aliases } }]
  })
  return [...references.filter(ref => !localNames.has(ref.dramaAsset!.id)), ...originals]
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
