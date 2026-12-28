import { useCallback, useMemo, useRef, useState } from 'react'
import { isProductionAsset } from '../../../../electron/shared/drama/productionRules'
import { orderBoardAssets, readBoardOrder, type BoardOrder } from '../assetBoardOrder'
import { matchesBoardSearch } from '../assetBoardSearch'
import { buildCharacterGroups, type CharacterGroup } from '../characterLooks'
import type { LibraryDocument } from '../librarySession'
import type { DramaAssetCategory } from '../model'
import { buildSceneVariantGroups, type SceneVariant, type SceneVariantGroup } from '../sceneVariants'
import { buildDossierCatalog, dossierFilter, dossierFocus, matchDossierVersions } from './dossierCatalog'

export type AssetPosition = { id: string; promptLabel?: string; scene?: string }
export type AssetBrowser = ReturnType<typeof useAssetBrowser>
export type AssetCategory = DramaAssetCategory | 'all'

/** The rail groups these same versions by identity. An item is never located by its display name. */
export function useAssetBrowser(projectId: string, doc: LibraryDocument | null, canvases: { id: string; name: string }[]) {
  const orderKey = 'oxlyc:drama-board-order:' + projectId
  const [order, setOrder] = useState(() => readBoardOrder(orderKey))
  const [category, setCategory] = useState<AssetCategory>('all')
  const [characterView, setCharacterView] = useState<'wardrobe' | 'looks'>('wardrobe')
  const [sceneId, setScene] = useState('')
  const [roleValue, setRole] = useState('')
  const [search, setSearch] = useState('')
  const [id, select] = useState('')
  const [positions, setPositions] = useState(new Map<string, AssetPosition>())
  const lastByCategory = useRef(new Map<DramaAssetCategory, string>())
  const scrollMemory = useRef<{ viewKey?: string; top: number } | null>(null)
  const { library, skillSource, sceneCanvases } = doc ?? {}
  const catalog = useMemo(() => library && buildDossierCatalog({ library, skillSource, sceneCanvases }),
    [library, skillSource, sceneCanvases])
  const active = useMemo(() => library?.assets.filter(a => isProductionAsset(a) && !a.userDeleted) ?? [], [library])
  const selected = catalog?.byAsset.has(id) ? id : catalog?.byAsset.values().next().value?.version.asset.id ?? ''
  const current = catalog?.byAsset.get(selected)
  const scene = catalog?.scenes.has(sceneId) ? sceneId : ''
  const roleOptions = useMemo(() => catalog && dossierFilter(catalog.categories.character, catalog.scenes), [catalog])
  const role = roleOptions?.name !== '场次' && roleOptions?.options.some(([key]) => key === roleValue) ? roleValue : ''
  const sceneVersionByAsset = useMemo(() => {
    const index = new Map<string, { group: SceneVariantGroup; version: SceneVariant }>()
    for (const kind of ['scene', 'prop'] as const) {
      for (const group of buildSceneVariantGroups(active, library?.scenes, kind)) {
        for (const version of group.versions) index.set(version.asset.id, { group, version })
      }
    }
    return index
  }, [active, library])
  const characterGroups = useMemo(() => doc ? buildCharacterGroups(doc, canvases) : [], [doc, canvases])
  const characterIndex = useMemo(() => {
    const index = new Map<string, { group: CharacterGroup; scenes: string[] }>()
    for (const group of characterGroups) {
      for (const look of group.looks) index.set(look.asset.id, {
        group, scenes: look.episodes.flatMap(episode => episode.scenes.map(s => s.id)),
      })
    }
    return index
  }, [characterGroups])
  const inScene = useCallback((assetId: string, key: string) => {
    return catalog?.byAsset.get(assetId)?.version.scenes.includes(key) || characterIndex.get(assetId)?.scenes.includes(key)
  }, [catalog, characterIndex])
  const assetsForScene = (key: string) => active.filter(a => inScene(a.id, key))
  const query = search.normalize('NFKC').trim().toLocaleLowerCase()
  const matches = useMemo(() => {
    if (!catalog || !doc) return []
    if (!query && !role) return scene ? active.filter(a => inScene(a.id, scene)) : active
    const found = new Set<string>()
    for (const entries of Object.values(catalog.categories)) {
      for (const entry of entries) {
        for (const v of matchDossierVersions(entry, roleOptions?.name ?? '', role, query)) found.add(v.asset.id)
      }
    }
    return active.filter(asset => {
      if (scene && !inScene(asset.id, scene)) return false
      if (found.has(asset.id)) return true
      const item = catalog.byAsset.get(asset.id)
      if (role && (!item || !matchDossierVersions(item.entry, roleOptions?.name ?? '', role, '').length)) return false
      if (!query || /^(?:场次?|#)?\s*\d+(?:[-–]\d+)?[a-z]?$/iu.test(query)) return false
      return matchesBoardSearch(asset, doc.generation[asset.id], query)
        || sceneVersionByAsset.get(asset.id)?.version.evidence.some(({ text }) => text.toLocaleLowerCase().includes(query))
    })
  }, [catalog, doc, active, role, roleOptions, scene, query, inScene, sceneVersionByAsset])
  const matchIds = useMemo(() => new Set(matches.map(asset => asset.id)), [matches])
  const visible = useMemo(() => orderBoardAssets(category === 'all' ? matches : matches.filter(a => a.category === category),
    library?.scenes ?? [], order), [matches, category, library, order])
  const isFiltered = category !== 'all' || !!scene || !!query || !!role
  const position = positions.get(selected)
  function rememberOrder(next: BoardOrder) {
    setOrder(next)
    try { localStorage.setItem(orderKey, next) } catch { /* The current session still remembers the order. */ }
  }
  function clearFilters(next: AssetCategory = 'all', scene = '') {
    setCategory(next)
    setSearch('')
    setRole('')
    setScene(scene)
  }
  function rememberPosition(next: AssetPosition) {
    setPositions(previous => new Map(previous).set(next.id, next))
  }
  function setSelected(next: string) {
    const item = catalog?.byAsset.get(next)
    if (current) lastByCategory.current.set(current.entry.category, selected)
    select(next)
    if (!item) return
    const kind = item.entry.category
    if (!matchIds.has(next)) clearFilters(kind)
    else if (category !== 'all' && category !== kind) setCategory(kind)
  }
  function openVersion(next: string) {
    const item = catalog?.byAsset.get(next)
    if (!item) return
    const focus = dossierFocus(item.version, query, scene)
    if (focus.promptLabel || focus.scene) rememberPosition({ id: next, ...focus })
    setSelected(next)
  }
  function reset() {
    clearFilters()
    select('')
    setPositions(new Map())
    lastByCategory.current.clear()
    scrollMemory.current = null
  }
  return {
    active, catalog, selected, setSelected, current, position, positions, rememberPosition, openVersion,
    category, setCategory, lastByCategory, scene, setScene, search, query, setSearch, role, roleOptions, setRole,
    order, rememberOrder, characterView, setCharacterView, matches, matchIds, visible, isFiltered, scrollMemory,
    sceneVersionByAsset, characterGroups, characterIndex, assetsForScene, clearFilters, reset,
  }
}
