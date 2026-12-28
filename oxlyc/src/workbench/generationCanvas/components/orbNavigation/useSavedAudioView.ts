import React from 'react'
import { useTranslation } from 'react-i18next'
import { parseOxlycLocalAssetUrl } from '../../../../media/oxlycLocalAssetUrl'
import { toast } from '../../../../ui/toast'
import type { AssetBrowserTab } from '../../../assets/assetBrowserModel'
import type { AssetRef } from '../../../assets/assetTypes'
import type { AudioRevealTarget } from '../../../assets/audioSaveFeedback'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { INITIAL_ORB_BOARD, type OrbBoardState } from './orbBoardModel'
import type { useOrbBoard } from './useOrbBoard'

type Board = ReturnType<typeof useOrbBoard>
export type SavedAudioRequest = AudioRevealTarget & { automatic?: boolean; finish: (asset?: AssetRef) => void }

export function findSavedAudio(assets: readonly AssetRef[], target: AudioRevealTarget & { automatic?: boolean }) {
  const local = parseOxlycLocalAssetUrl(target.url)
  if (!target.url || (local && local.projectId !== target.projectId)) return
  const exact = assets.find(asset => {
    if (asset.kind !== 'audio') return false
    const origin = asset.origin
    if (origin.source === 'project' && origin.projectId !== target.projectId) return false
    if (asset.renderUrl === target.url) return true
    if (!local) return false
    const file = parseOxlycLocalAssetUrl(asset.renderUrl)
    if (file && file.projectId !== local.projectId) return false
    return file?.relativePath === local.relativePath || (origin.source === 'project' && origin.relativePath === local.relativePath)
  })
  if (exact || !target.automatic || !target.urls?.length) return exact
  // A user can delete the newest file before opening Audio. Fall back only to
  // another file in this batch, never to an unrelated clip with a similar name.
  const byUrl = new Map(assets.filter(asset => asset.kind === 'audio' &&
    (asset.origin.source !== 'project' || asset.origin.projectId === target.projectId)).map(asset => [asset.renderUrl, asset]))
  for (const url of target.urls) {
    const file = parseOxlycLocalAssetUrl(url)
    if (file && file.projectId !== target.projectId) continue
    const asset = byUrl.get(url)
    if (asset) return asset
  }
}

export function savedAudioViewport(state: OrbBoardState, node: Board['layout']['nodes'][number],
  size: Board['size'], rail: Pick<HTMLElement, 'offsetLeft' | 'offsetWidth' | 'offsetTop'>): OrbBoardState {
  const left = rail.offsetLeft + rail.offsetWidth + 24, top = rail.offsetTop + 24
  const width = size.width - left - 24, height = size.height - top - 72
  // A previous fit-to-all view can shrink a large library to 12%, making the title illegible.
  const zoom = Math.max(.12, Math.min(Math.max(INITIAL_ORB_BOARD.zoom, state.zoom), width / node.width, height / node.height))
  const x = node.position.x * zoom + state.offset.x, y = node.position.y * zoom + state.offset.y
  if (zoom === state.zoom && x >= left - 16 && y >= top + 8 &&
    x + node.width * zoom <= size.width - 8 && y + node.height * zoom <= size.height - 72) return state
  return { ...state, zoom, offset: {
    x: left + width / 2 - (node.position.x + node.width / 2) * zoom,
    y: top + height / 2 - (node.position.y + node.height / 2) * zoom,
  } }
}

/** The library is virtualized: resolve against its model before the destination element exists. */
export function useSavedAudioView({ request, board, filterRail, allAssets, filter, onFilter, loading, refresh }: {
  request?: SavedAudioRequest; board: Board; filterRail: React.RefObject<HTMLElement | null>
  allAssets: AssetRef[]; filter: AssetBrowserTab; onFilter: (filter: AssetBrowserTab) => void
  loading: boolean; refresh: () => void
}) {
  const { t } = useTranslation()
  const refreshed = React.useRef<SavedAudioRequest>(undefined)
  const { current, layout, setSelected, size, update } = board
  React.useEffect(() => {
    if (!request) return
    const timeout = setTimeout(() => {
      if (!request.automatic && useProjectCanvasStore.getState().projectId === request.projectId) toast(t('assetLibrary.trim.locateFailed'), 'warning')
      request.finish()
    }, 10_000)
    return () => clearTimeout(timeout)
  }, [request, t])

  React.useEffect(() => {
    const rail = filterRail.current
    if (!request || loading || !rail || !size.width || !size.height) return
    if (useProjectCanvasStore.getState().projectId !== request.projectId) return
    const asset = findSavedAudio(allAssets, request)
    if (!asset) {
      // A previously cached list may predate the file. Let further index updates arrive without polling.
      if (refreshed.current !== request) { refreshed.current = request; refresh() }
      return
    }
    if (request.preferredTag) {
      // The new file and its classification arrive on separate subscriptions.
      if (!asset.audioTag) return
      if (filter !== asset.audioTag) { onFilter(asset.audioTag); return }
    }
    const node = layout.nodes.find(item => item.asset === asset)
    if (!node) {
      if (filter !== 'audio') onFilter('audio')
      return
    }
    update(savedAudioViewport(current.current, node, size, rail))
    setSelected(new Set([asset.id]))
    request.finish(asset)
  }, [request, loading, filterRail, size, allAssets, layout, filter, onFilter, refresh, current, update, setSelected])
}
