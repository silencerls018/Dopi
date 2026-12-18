import React from 'react'
import { useTranslation } from 'react-i18next'
import { parseOxlycLocalAssetUrl } from '../../../../media/oxlycLocalAssetUrl'
import { toast } from '../../../../ui/toast'
import type { AssetBrowserTab } from '../../../assets/assetBrowserModel'
import type { AssetRef } from '../../../assets/assetTypes'
import type { AudioRevealTarget } from '../../../assets/audioSaveFeedback'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import type { OrbBoardState } from './orbBoardModel'
import type { useOrbBoard } from './useOrbBoard'

type Board = ReturnType<typeof useOrbBoard>
export type SavedAudioRequest = AudioRevealTarget & { finish: () => void }

export function findSavedAudio(assets: readonly AssetRef[], target: AudioRevealTarget) {
  const local = parseOxlycLocalAssetUrl(target.url)
  if (!target.url || (local && local.projectId !== target.projectId)) return
  return assets.find(asset => {
    if (asset.kind !== 'audio') return false
    const origin = asset.origin
    if (origin.source === 'project' && origin.projectId !== target.projectId) return false
    if (asset.renderUrl === target.url) return true
    if (!local) return false
    const file = parseOxlycLocalAssetUrl(asset.renderUrl)
    if (file && file.projectId !== local.projectId) return false
    return file?.relativePath === local.relativePath || (origin.source === 'project' && origin.relativePath === local.relativePath)
  })
}

export function savedAudioViewport(state: OrbBoardState, node: Board['layout']['nodes'][number],
  size: Board['size'], rail: Pick<HTMLElement, 'offsetLeft' | 'offsetWidth' | 'offsetTop'>): OrbBoardState {
  const left = rail.offsetLeft + rail.offsetWidth + 24, top = rail.offsetTop + 24
  const width = size.width - left - 24, height = size.height - top - 72
  const zoom = Math.max(.12, Math.min(state.zoom, width / node.width, height / node.height))
  return { ...state, zoom, offset: {
    x: left + width / 2 - (node.position.x + node.width / 2) * zoom,
    y: top + height / 2 - (node.position.y + node.height / 2) * zoom,
  } }
}

/** The library is virtualized: resolve against its model before the destination element exists. */
export function useSavedAudioView({ request, board, filterRail, allAssets, filter, onFilter, loading, refresh }: {
  request?: SavedAudioRequest; board: Board; filterRail: React.RefObject<HTMLElement>
  allAssets: AssetRef[]; filter: AssetBrowserTab; onFilter: (filter: AssetBrowserTab) => void
  loading: boolean; refresh: () => void
}) {
  const { t } = useTranslation()
  const refreshed = React.useRef<SavedAudioRequest>()
  const { current, layout, setSelected, size, update } = board
  React.useEffect(() => {
    if (!request) return
    const timeout = setTimeout(() => {
      if (useProjectCanvasStore.getState().projectId === request.projectId) toast(t('assetLibrary.trim.locateFailed'), 'warning')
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
    const node = layout.nodes.find(item => item.asset === asset)
    if (!node) {
      if (filter !== 'audio') onFilter('audio')
      return
    }
    update(savedAudioViewport(current.current, node, size, rail))
    setSelected(new Set([asset.id]))
    request.finish()
  }, [request, loading, filterRail, size, allAssets, layout, filter, onFilter, refresh, current, update, setSelected])
}
