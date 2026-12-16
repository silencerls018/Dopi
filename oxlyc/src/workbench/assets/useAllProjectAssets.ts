import useSWRSubscription, { type SWRSubscriptionOptions } from 'swr/subscription'
import { getDesktopBridge, type DesktopAssetDto } from '../../desktop/bridge'
import { getDesktopActiveProjectId, subscribeDesktopActiveProjectIdChange } from '../../desktop/activeProject'
import { buildWorkspaceFileUrl } from '../explorer/workspaceFileDrag'
import React from 'react'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { scheduleAfterWindowReturn } from '../common/scheduleAfterWindowReturn'
import { audioDisplayName, type AssetKind, type AssetRef } from './assetTypes'

type AllProjectAssetsSnapshot = {
  assets: AssetRef[]
  loading: boolean
  checkedProjectIds?: string[]
}

const ASSET_PAGE_LIMIT = 500
const BACKGROUND_REVALIDATE_MS = 30_000
const ASSET_REFRESH_EVENT = 'oxlyc:all-project-assets:refresh'
const EMPTY_ASSETS: AllProjectAssetsSnapshot = { assets: [], loading: true }

/** Share one refresh across consumers; omit projectId for an explicit full refresh. */
export function refreshAllProjectAssets(projectId?: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ASSET_REFRESH_EVENT, { detail: { projectId } }))
  }
}

function parseProjectIds(records: unknown): string[] {
  if (!Array.isArray(records)) return []
  const ids = new Set<string>()
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const id = String((record as { id?: unknown }).id || '').trim()
    if (id) ids.add(id)
  }
  return [...ids]
}

function kindFromDesktopAsset(asset: DesktopAssetDto): AssetKind | null {
  const mediaType = typeof asset.data.mediaType === 'string' ? asset.data.mediaType.toLowerCase() : ''
  if (mediaType === 'image' || mediaType === 'video' || mediaType === 'audio') return mediaType
  const contentType = typeof asset.data.contentType === 'string' ? asset.data.contentType.toLowerCase() : ''
  if (contentType.startsWith('image/')) return 'image'
  if (contentType.startsWith('video/')) return 'video'
  if (contentType.startsWith('audio/')) return 'audio'
  if (/\.(png|jpe?g|webp|gif|avif)$/i.test(asset.name)) return 'image'
  if (/\.(mp4|webm|mov|m4v)$/i.test(asset.name)) return 'video'
  if (/\.(mp3|wav|m4a|aac|ogg|flac)$/i.test(asset.name)) return 'audio'
  return null
}

function assetRefFromDesktopAsset(asset: DesktopAssetDto): AssetRef | null {
  if (asset.name.endsWith('.meta')) return null
  const kind = kindFromDesktopAsset(asset)
  if (!kind) return null
  const projectId = String(asset.projectId || '').trim()
  const relativePath = typeof asset.data.relativePath === 'string' ? asset.data.relativePath.trim() : ''
  if (!projectId || !relativePath) return null
  const url = typeof asset.data.url === 'string' && asset.data.url.trim()
    ? asset.data.url.trim()
    : buildWorkspaceFileUrl(projectId, relativePath)
  return {
    id: `${projectId}:${asset.data.mediaKey || relativePath}`,
    kind,
    name: kind === 'audio' ? audioDisplayName(asset.name || relativePath.split('/').pop() || kind) : asset.name || relativePath.split('/').pop() || kind,
    createdAt: asset.createdAt,
    updatedAt: asset.updatedAt,
    renderUrl: url,
    ownerNodeId: typeof asset.data.ownerNodeId === 'string' && asset.data.ownerNodeId.trim()
      ? asset.data.ownerNodeId.trim()
      : undefined,
    ...(asset.data.visualTag === 'character' || asset.data.visualTag === 'scene' || asset.data.visualTag === 'prop' ? { semanticTag: asset.data.visualTag } : {}),
    source: 'project',
    origin: { source: 'project', projectId, relativePath },
  }
}

export function assetTimeValue(asset: AssetRef): number {
  const updated = asset.updatedAt ? Date.parse(asset.updatedAt) : 0
  if (Number.isFinite(updated) && updated > 0) return updated
  const created = asset.createdAt ? Date.parse(asset.createdAt) : 0
  if (Number.isFinite(created) && created > 0) return created
  const idTime = asset.id.match(/\d{12,}/)?.[0]
  return idTime ? Number(idTime) : 0
}

export function mergeAssetRefs(...groups: readonly (readonly AssetRef[])[]): AssetRef[] {
  const byKey = new Map<string, AssetRef>()
  for (const group of groups) {
    for (const asset of group) {
      const key = asset.renderUrl || asset.id
      if (!byKey.has(key)) byKey.set(key, asset)
    }
  }
  return [...byKey.values()].sort((left, right) => {
    const timeResult = assetTimeValue(right) - assetTimeValue(left)
    if (timeResult !== 0) return timeResult
    const nameResult = left.name.localeCompare(right.name, 'zh-CN')
    if (nameResult !== 0) return nameResult
    return left.id.localeCompare(right.id)
  })
}

type AssetSubscriptionKey = string | readonly [string, string]
/** Consumers with the same scope share one paginated scan and one update listener. */
export function subscribeAllProjectAssets(key: AssetSubscriptionKey, { next }: SWRSubscriptionOptions<AllProjectAssetsSnapshot>) {
  const scope = typeof key === 'string' ? undefined : key[1]
  const desktop = getDesktopBridge()
  if (!desktop?.assets?.list || (!scope && !desktop.projects)) {
    next(null, { assets: [], loading: false })
    return () => undefined
  }
  let disposed = false
  let revision = 0
  let running = false
  let refreshEveryProject = true
  let checkStaleProjects = false
  const dirtyProjects = new Set<string>()
  const checkedAt = new Map<string, number>()
  let cancelFocus: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame: number | undefined
  const clearFrame = () => {
    if (frame !== undefined) window.cancelAnimationFrame(frame)
    frame = undefined
  }
  const scan = async () => {
    timer = undefined
    running = true
    const version = revision
    const current = () => !disposed && version === revision
    try {
      const projectIds = new Set(scope ? [scope] : parseProjectIds(
        desktop.projects.listAsync ? await desktop.projects.listAsync() : desktop.projects.list(),
      ))
      if (!current()) return
      for (const id of checkedAt.keys()) if (!projectIds.has(id)) checkedAt.delete(id)
      for (const id of dirtyProjects) if (!projectIds.has(id)) dirtyProjects.delete(id)
      for (const id of projectIds) {
        const lastCheck = checkedAt.get(id)
        if (refreshEveryProject || lastCheck === undefined ||
          (checkStaleProjects && Date.now() - lastCheck >= BACKGROUND_REVALIDATE_MS)) dirtyProjects.add(id)
      }
      refreshEveryProject = false
      checkStaleProjects = false
      const completed = new Set<string>()
      const loaded = new Map<string, AssetRef>()
      const publish = (loading: boolean) => {
        clearFrame()
        if (!current()) return
        next(null, (state) => ({
          // Keep previous pages until that project has fully loaded. A failed project
          // retains its last good assets; a removed project is absent from projectIds.
          assets: mergeAssetRefs([...loaded.values()], (state?.assets ?? []).filter((asset) =>
            asset.origin.source === 'project' && projectIds.has(asset.origin.projectId) && !completed.has(asset.origin.projectId))),
          loading,
          checkedProjectIds: [...checkedAt.keys()].filter(id => !dirtyProjects.has(id)),
        }))
      }
      for (const projectId of projectIds) {
        if (!dirtyProjects.has(projectId)) continue
        let cursor: string | null = null
        try {
          do {
            const page = await desktop.assets.list({ projectId, cursor, limit: ASSET_PAGE_LIMIT })
            if (!current()) return
            for (const asset of page.items) {
              if (asset.projectId !== projectId) continue
              const ref = assetRefFromDesktopAsset(asset)
              if (ref && !loaded.has(ref.renderUrl)) loaded.set(ref.renderUrl, ref)
            }
            cursor = page.cursor
            // First load streams early pages. A recheck keeps the complete old list
            // until the replacement is ready, avoiding repeated full-list sorts.
            if (cursor && !checkedAt.has(projectId) && frame === undefined) {
              frame = window.requestAnimationFrame(() => publish(true))
            }
          } while (cursor)
          completed.add(projectId)
          checkedAt.set(projectId, Date.now())
          dirtyProjects.delete(projectId)
          // Commit completed projects before a later refresh can cancel the frame.
          if (dirtyProjects.size) publish(true)
        } catch { /* A failed project must not erase its last successful snapshot. */ }
        if (!current()) return
      }
      publish(false)
    } catch {
      if (current()) next(null, (state) => ({ assets: state?.assets ?? [], loading: false }))
    } finally {
      running = false
      if (!disposed && version !== revision) schedule()
    }
  }
  const schedule = () => {
    if (timer) clearTimeout(timer)
    if (!running && !disposed) timer = setTimeout(() => { void scan() }, 80)
  }
  const enqueue = () => {
    revision += 1
    clearFrame()
    next(null, state => state?.loading ? state : { assets: state?.assets ?? [], loading: true })
    schedule()
  }
  const refreshAll = () => { refreshEveryProject = true; enqueue() }
  const refreshProject = (projectId: string) => {
    if (scope && scope !== projectId) return
    if (projectId) dirtyProjects.add(projectId)
    enqueue()
  }
  const revalidate = () => {
    // Recheck the current project for external edits. Background projects are
    // revalidated on focus after 30s, rather than rescanned on every window hop.
    checkStaleProjects = true
    refreshProject(scope ?? getDesktopActiveProjectId())
  }
  const refreshOnFocus = () => {
    cancelFocus?.()
    cancelFocus = scheduleAfterWindowReturn(revalidate)
  }
  const refreshRequested = (event: Event) => {
    const projectId = event instanceof CustomEvent ? event.detail?.projectId : undefined
    if (typeof projectId === 'string' && projectId) refreshProject(projectId)
    else refreshAll()
  }
  const unsubscribeAssets = desktop.assets.onUpdated?.((event) => refreshProject(event.projectId))
  const unsubscribeProject = scope ? undefined : subscribeDesktopActiveProjectIdChange(refreshProject)
  window.addEventListener(ASSET_REFRESH_EVENT, refreshRequested)
  window.addEventListener('focus', refreshOnFocus)
  enqueue()
  return () => {
    disposed = true
    cancelFocus?.()
    clearFrame()
    if (timer) clearTimeout(timer)
    unsubscribeAssets?.()
    unsubscribeProject?.()
    window.removeEventListener(ASSET_REFRESH_EVENT, refreshRequested)
    window.removeEventListener('focus', refreshOnFocus)
  }
}

export function useAllProjectAssets(projectId?: string): AllProjectAssetsSnapshot & { refresh: (projectId?: string) => void } {
  const key = 'oxlyc:all-project-assets:v1'
  const subscriptionKey = projectId === undefined ? key : projectId ? [key, projectId] as const : null
  const { data } = useSWRSubscription(subscriptionKey, subscribeAllProjectAssets)
  const names = useProjectCanvasStore(state => state.audioAssetNames)
  const snapshot = data ?? EMPTY_ASSETS
  const assets = React.useMemo(() => {
    if (!Object.keys(names).length) return snapshot.assets
    return snapshot.assets.map(asset =>
      asset.kind === 'audio' && names[asset.renderUrl] ? { ...asset, name: names[asset.renderUrl] } : asset)
  }, [snapshot.assets, names])
  const refresh = React.useCallback((id = projectId) => refreshAllProjectAssets(id), [projectId])
  return { ...snapshot, loading: subscriptionKey !== null && snapshot.loading, assets, refresh }
}

export function useCurrentProjectAssets() {
  const projectId = useProjectCanvasStore(state => state.projectId)
  return useAllProjectAssets(projectId)
}
