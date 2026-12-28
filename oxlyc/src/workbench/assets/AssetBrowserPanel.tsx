import React from 'react'
import { DesignSearchInput } from '../../design'
import { JoinAudioMenuItem } from './JoinAudioMenuItem'
import { AudioClassificationMenu } from './AudioClassificationMenu'
import { AudioActionsButton, CloneVoiceMenuItem } from './AudioAssetActions'
import { useAssetVoiceClone } from './useAssetVoiceClone'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import { IconCut, IconFocusCentered, IconFolderOpen, IconPhoto, IconTrash } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { AssetBrowserThumb } from './AssetBrowserThumb'
import { AssetPreviewDialog } from './AssetPreviewDialog'
import { useAudioTrimDialog } from './useAudioTrimDialog'
import { ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag } from './assetLibraryDrag'
import { assetToDragPayload } from './assetLibraryUsage'
import { useAssetBrowserPool } from './useAssetBrowserPool'
import { filterAndSortBrowserAssets, type AssetBrowserTab } from './assetBrowserModel'
import { audioAssetPaletteKey, selectedAudioAssets, type AssetRef } from './assetTypes'
import { AssetBrowserCategoryNav } from './AssetBrowserCategoryNav'
import { AssetBrowserUploadButton } from './AssetBrowserUploadButton'
import { useAssetBrowserUpload } from './useAssetBrowserUpload'
import { getDesktopBridge } from '../../desktop/bridge'
import { parseOxlycLocalAssetUrl, type OxlycLocalAssetTarget } from '../../media/oxlycLocalAssetUrl'
import { addAssetToCurrentCanvas } from './addAssetToCurrentCanvas'
import { useAssetDeletion } from './useAssetDeletion'
import { VirtualAssetGrid } from './VirtualAssetGrid'
import { useHoverMediaPreview } from '../../media/useHoverMediaPreview'
import { categoryLocations, findAssetCanvasLocation } from './locateAssetOnCanvas'
import { imageCopyMap } from '../../../electron/shared/drama/imageReferenceCopies'
import { RainbowDotIcon } from '../../ui/app-shell/RainbowDotIcon'
import { useWorkbenchStore } from '../workbenchStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { AssetTileSize } from './AssetTileSize'
import { useAssetTileSize } from './useAssetTileSize'

// 等满常见系统双击窗口：单击稍后打开预览，双击则在第二下立刻取消等待并落到画布。
const SINGLE_CLICK_PREVIEW_DELAY_MS = 500
const scrollPositions = new Map<string, number>()

/** 左栏与素材选择器共用数据源。声音在卡片内播放，图片和视频可放大预览。 */
export default function AssetBrowserPanel({ projectId, active = true }: { projectId: string | null; active?: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const { assets, canvasAssets, canvasName, projectAssets, loading, refresh } = useAssetBrowserPool(projectId)
  const deleteAssets = useAssetDeletion(projectId, refresh)
  const trim = useAudioTrimDialog(projectId, refresh)
  const clone = useAssetVoiceClone(projectId)
  const canvasState = useProjectCanvasStore()
  const [canvasOnly, setCanvasOnly] = React.useState(false)
  const [tab, setTab] = React.useState<AssetBrowserTab>('all')
  const [query, setQuery] = React.useState('')
  const [previewAsset, setPreviewAsset] = React.useState<AssetRef | null>(null)
  const previewTimerRef = React.useRef<number | null>(null)
  const scrollRef = React.useRef<HTMLDivElement | null>(null)
  const [scrollElement, setScrollElement] = React.useState<HTMLDivElement | null>(null)
  const upload = useAssetBrowserUpload({
    tab, projectId, projectAssets, refresh, query, setQuery, canvasOnly, setCanvasOnly, scrollElement,
  })
  const attachScroll = React.useCallback((element: HTMLDivElement | null) => {
    scrollRef.current = element
    setScrollElement(element)
  }, [])
  const [contextMenu, setContextMenu] = React.useState<{
    asset: AssetRef
    x: number
    y: number
    revealTarget: OxlycLocalAssetTarget | null
  } | null>(null)
  const [selectedAudio, setSelectedAudio] = React.useState<string[]>([])
  const tileSize = useAssetTileSize()

  const filtered = React.useMemo(
    () => filterAndSortBrowserAssets(canvasOnly ? canvasAssets : assets, { tab, query }),
    [assets, canvasAssets, canvasOnly, query, tab],
  )
  const scrollKey = `${projectId || 'no-project'}:${canvasOnly ? canvasName : 'all'}:${tab}`
  const scrollKeyRef = React.useRef(scrollKey)
  React.useEffect(() => { setSelectedAudio([]); setContextMenu(null) }, [scrollKey, query, active])

  const cancelPendingPreview = React.useCallback((): void => {
    if (previewTimerRef.current === null) return
    window.clearTimeout(previewTimerRef.current)
    previewTimerRef.current = null
  }, [])

  const openAssetPreview = React.useCallback((asset: AssetRef): void => {
    cancelPendingPreview()
    setPreviewAsset(asset)
  }, [cancelPendingPreview])
  const hoverPreview = React.useCallback((hovered: Element) => {
    const id = hovered.closest('[data-preview-asset-id]')?.getAttribute('data-preview-asset-id')
    const asset = filtered.find((candidate) => candidate.id === id)
    if (!asset || (asset.kind !== 'image' && asset.kind !== 'video')) return null
    return () => openAssetPreview(asset)
  }, [filtered, openAssetPreview])
  const hoverPreviewRef = useHoverMediaPreview<HTMLDivElement>(active && !previewAsset && !contextMenu && !trim.active && !clone.active ? hoverPreview : null)
  const compareKey = React.useMemo(() => {
    const asset = contextMenu?.asset
    if (!asset || asset.kind !== 'image' || !projectId || projectId !== canvasState.projectId) return ''
    const locations = categoryLocations(asset, canvasAssets, canvasState.canvases, canvasState.activeCanvasId)
    if (locations.some(item => item.url === asset.renderUrl)) return ''
    const urls = new Set([asset.renderUrl, ...locations.map(item => item.url)])
    return urls.size > 1 ? JSON.stringify([...urls]) : ''
  }, [contextMenu, canvasAssets, canvasState, projectId])
  const [verified, setVerified] = React.useState<{ key: string; copies: ReadonlyMap<string, string> }>()
  React.useEffect(() => {
    if (!compareKey || !projectId) { setVerified(undefined); return }
    let cancelled = false
    void imageCopyMap(projectId, JSON.parse(compareKey), getDesktopBridge()?.assets?.identicalProjectImages).then(copies => {
      if (!cancelled) setVerified({ key: compareKey, copies })
    })
    return () => { cancelled = true }
  }, [compareKey, projectId])
  const contextLocation = React.useMemo(() => contextMenu && canvasState.projectId === projectId
    ? findAssetCanvasLocation(contextMenu.asset, canvasAssets, canvasState.canvases, canvasState.activeCanvasId,
      verified?.key === compareKey ? verified.copies : undefined)
    : null, [contextMenu, canvasAssets, canvasState, projectId, verified, compareKey])

  const handleAssetClick = React.useCallback((asset: AssetRef, event: React.MouseEvent<HTMLElement>): void => {
    cancelPendingPreview()
    if (asset.kind === 'audio' && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      setSelectedAudio(ids => ids.includes(asset.id) ? ids.filter(id => id !== asset.id) : [...ids, asset.id])
      return
    }
    setSelectedAudio(asset.kind === 'audio' ? [asset.id] : [])
    if (asset.kind === 'audio' || event.detail > 1) return
    if (event.detail === 0) {
      openAssetPreview(asset)
      return
    }
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null
      openAssetPreview(asset)
    }, SINGLE_CLICK_PREVIEW_DELAY_MS)
  }, [cancelPendingPreview, openAssetPreview])

  const handleAssetDoubleClick = React.useCallback((asset: AssetRef, event: React.MouseEvent<HTMLElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    cancelPendingPreview()
    setPreviewAsset(null)
    addAssetToCurrentCanvas(asset)
  }, [cancelPendingPreview])

  React.useEffect(() => cancelPendingPreview, [cancelPendingPreview])

  React.useEffect(() => {
    if (active) return
    setContextMenu(null)
    cancelPendingPreview()
  }, [active, cancelPendingPreview])

  React.useLayoutEffect(() => {
    if (scrollKeyRef.current !== scrollKey && scrollRef.current) {
      scrollPositions.set(scrollKeyRef.current, scrollRef.current.scrollTop)
      scrollKeyRef.current = scrollKey
    }
    if (!active || !scrollRef.current) return undefined
    const element = scrollRef.current
    const saved = scrollPositions.get(scrollKey) ?? 0
    element.scrollTop = saved
    // Chromium can apply scroll anchoring after a hidden subtree becomes visible.
    // Reassert once on the next frame so a just-finished video cover cannot nudge the restored position.
    const frame = window.requestAnimationFrame(() => {
      element.scrollTop = saved
    })
    return () => window.cancelAnimationFrame(frame)
  }, [active, scrollKey])

  React.useEffect(() => () => {
    if (scrollRef.current) scrollPositions.set(scrollKeyRef.current, scrollRef.current.scrollTop)
  }, [])

  const handleDragStart = React.useCallback((asset: AssetRef, event: React.DragEvent<HTMLElement>): void => {
    const rect = event.currentTarget.getBoundingClientRect()
    const payload = assetToDragPayload(asset, {
      xRatio: rect.width > 0 ? Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)) : 0.5,
      yRatio: rect.height > 0 ? Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)) : 0.5,
    })
    event.dataTransfer.setData(ASSET_LIBRARY_DRAG_MIME, serializeAssetLibraryDrag(payload))
    event.dataTransfer.setData('text/plain', asset.name)
    event.dataTransfer.effectAllowed = 'copy'
  }, [])

  const openMenu = React.useCallback((asset: AssetRef, x: number, y: number): void => {
    cancelPendingPreview()
    const revealTarget = asset.origin.source === 'project'
      ? { projectId: asset.origin.projectId, relativePath: asset.origin.relativePath }
      : parseOxlycLocalAssetUrl(asset.renderUrl)
    setSelectedAudio(ids => ids.includes(asset.id) ? ids : asset.kind === 'audio' ? [asset.id] : [])
    setContextMenu({ asset, x, y, revealTarget })
  }, [cancelPendingPreview])

  const handleContextMenu = React.useCallback((asset: AssetRef, event: React.MouseEvent<HTMLElement>): void => {
    event.preventDefault()
    event.stopPropagation()
    openMenu(asset, event.clientX, event.clientY)
  }, [openMenu])

  const handleDeleteAsset = React.useCallback(async (asset: AssetRef): Promise<void> => {
    setContextMenu(null)
    const deleted = await deleteAssets([asset])
    setPreviewAsset((current) => current && deleted.includes(current.id) ? null : current)
  }, [deleteAssets])

  React.useEffect(() => {
    if (!active || !contextMenu) return
    const close = (): void => setContextMenu(null)
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('pointerdown', close)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('pointerdown', close)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [active, contextMenu])

  return (
    <div ref={hoverPreviewRef} {...(active && upload.dropHandlers)} className="oxlyc-ui-chrome studio-surface asset-browser-panel flex min-h-0 flex-1 flex-col">
      <div className="studio-toolbar flex flex-wrap items-center gap-3 shrink-0 px-3 py-3">
        <DesignSearchInput value={query} onChange={setQuery} size="md" className="w-full"
          placeholder={t('assetLibrary.picker.searchPlaceholder')} ariaLabel={t('assetLibrary.picker.searchAria')} />
        <div className="flex w-full flex-wrap items-center gap-2 text-caption tabular-nums text-oxlyc-ink-60">
          <span>{t('assetLibrary.assetCount', { count: filtered.length })}</span>
          <AssetBrowserUploadButton {...upload.buttonProps} />
          <AssetTileSize />
        </div>
      </div>

      <AssetBrowserCategoryNav tab={tab} onChange={setTab} canvasOnly={canvasOnly} onScopeChange={setCanvasOnly} canvasName={canvasName} />

      <div
        ref={attachScroll}
        className="studio-grid min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [overflow-anchor:none]"
        data-asset-browser-scroll="true"
        onScroll={(event) => {
          if (active) scrollPositions.set(scrollKey, event.currentTarget.scrollTop)
        }}
      >
        {loading && !filtered.length ? (
          <div className="grid h-full place-items-center text-body-sm text-oxlyc-ink-40">{t('assetLibrary.picker.loading')}</div>
        ) : filtered.length ? (
          <VirtualAssetGrid assets={filtered} tileSize={tileSize} scrollElement={scrollElement} renderAsset={(asset) => asset.kind === 'audio' ? (
            <div key={asset.id} data-audio-asset-row="true" className={selectedAudio.includes(asset.id) ? 'ring-2 ring-inset ring-oxlyc-accent' : undefined} data-preview-asset-id={asset.id} draggable tabIndex={0} role="group" aria-label={asset.name}
              onClickCapture={event => {
                if (event.ctrlKey || event.metaKey || event.shiftKey) {
                  event.preventDefault(); event.stopPropagation(); handleAssetClick(asset, event)
                }
              }}
              style={{ height: 96 }} onContextMenu={event => handleContextMenu(asset, event)} onDragStart={event => handleDragStart(asset, event)}
              onClick={event => handleAssetClick(asset, event)}
              onDoubleClick={event => handleAssetDoubleClick(asset, event)}
              onKeyDown={event => {
                if (event.target === event.currentTarget && event.key === 'Enter') {
                  event.stopPropagation()
                  event.currentTarget.querySelector<HTMLButtonElement>('.audio-waveform-toggle')?.click()
                }
              }}>
              <AudioWaveformPlayer url={asset.renderUrl} title={asset.name} paletteKey={audioAssetPaletteKey(asset)}
                actions={<AudioActionsButton name={asset.name} expanded={contextMenu?.asset.id === asset.id}
                  onOpen={(x, y) => contextMenu?.asset.id === asset.id ? setContextMenu(null) : openMenu(asset, x, y)} />} />
            </div>
          ) : (
              <button
                key={asset.id}
                type="button"
                draggable
                title={asset.name}
                data-preview-asset-id={asset.id}
                onClick={(event) => handleAssetClick(asset, event)}
                onDoubleClick={(event) => handleAssetDoubleClick(asset, event)}
                onContextMenu={(event) => handleContextMenu(asset, event)}
                onDragStart={(event) => {
                  cancelPendingPreview()
                  handleDragStart(asset, event)
                }}
                className={cn(
                  'studio-card group min-w-0 overflow-hidden text-left',
                  'hover:border-oxlyc-accent hover:shadow-oxlyc-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oxlyc-accent',
                )}
                style={{ contentVisibility: 'auto', containIntrinsicSize: `${tileSize}px ${Math.round(tileSize * 0.82)}px` } as React.CSSProperties}
              >
                <span className="relative block w-full overflow-hidden bg-oxlyc-ink-10" style={{ height: Math.max(64, Math.round(tileSize * 0.72)) }}>
                  <AssetBrowserThumb asset={asset} active={active} tileSize={tileSize} playSize={Math.max(20, Math.min(42, Math.round(tileSize / 5)))} />
                </span>
                <span className="flex min-w-0 items-center gap-2 px-2.5 py-2">
                  <span className="min-w-0 flex-1 truncate text-caption text-oxlyc-ink">{asset.name}</span>
                  <span className="shrink-0 text-micro text-oxlyc-ink-40">{t(`assetLibrary.${asset.kind}`)}</span>
                </span>
              </button>
            )} />
        ) : (
          <div className="grid h-full place-items-center">
            <div className="flex flex-col items-center gap-2 text-oxlyc-ink-40">
              <IconPhoto size={32} stroke={1.4} aria-hidden="true" />
              <span className="text-body-sm">{query ? t('assetLibrary.picker.noMatches') : t('assetLibrary.picker.emptyCategory')}</span>
            </div>
          </div>
        )}
      </div>

      {previewAsset ? <AssetPreviewDialog asset={previewAsset} onClose={() => setPreviewAsset(null)} /> : null}
      {trim.dialog}
      {clone.dialog}
      {active && contextMenu ? (
        <div
          className="fixed z-[140] min-w-52 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-1.5 shadow-oxlyc-lg"
          style={{ left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 224)), top: Math.max(8, Math.min(contextMenu.y, window.innerHeight - (contextMenu.asset.kind === 'audio' ? 396 : 132))),
            maxHeight: 'calc(100vh - 16px)', overflowY: 'auto' }}
          role="menu"
          aria-label={contextMenu.asset.name}
          onPointerDown={(event) => event.stopPropagation()}
        >
          {contextMenu.asset.kind === 'audio' && <CloneVoiceMenuItem onClick={() => { clone.open(contextMenu.asset); setContextMenu(null) }} />}
          <JoinAudioMenuItem clips={selectedAudioAssets(filtered, selectedAudio, contextMenu.asset.id)} projectId={projectId} onClose={() => setContextMenu(null)} onSaved={refresh} />
          <AudioClassificationMenu asset={contextMenu.asset} onClose={() => setContextMenu(null)} />
          {contextMenu.asset.kind === 'audio' && <button type="button" role="menuitem"
            className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-caption text-oxlyc-ink hover:bg-oxlyc-ink-05"
            onClick={() => { cancelPendingPreview(); trim.open(contextMenu.asset); setContextMenu(null) }}>
            <IconCut size={15} />{t('assetLibrary.trim.title')}
          </button>}
          <button
            type="button"
            disabled={!contextLocation || (!!compareKey && verified?.key !== compareKey)}
            className={cn(
              'flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-caption',
              contextLocation ? 'text-oxlyc-ink hover:bg-oxlyc-ink-05' : 'cursor-not-allowed text-oxlyc-ink-60',
            )}
            role="menuitem"
            onClick={() => {
              if (!contextLocation || !switchProjectCanvas(contextLocation.canvasId)) return
              setContextMenu(null)
              useWorkbenchStore.getState().setWorkspaceMode('generation')
              window.requestAnimationFrame(() => {
                window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId: contextLocation.nodeId } }))
              })
            }}
          >
            {contextLocation?.canvasId === canvasState.activeCanvasId ? <IconFocusCentered size={15} stroke={1.9} aria-hidden="true" /> : <RainbowDotIcon />}
            {contextLocation ? t('assetLibrary.locateInCanvas', { name: contextLocation.canvasName }) : t('assetLibrary.notOnAnyCanvas')}
          </button>
          <button
            type="button"
            disabled={!contextMenu.revealTarget}
            className={cn(
              'flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-caption',
              contextMenu.revealTarget
                ? 'text-oxlyc-ink hover:bg-oxlyc-ink-05'
                : 'cursor-not-allowed text-oxlyc-ink-30',
            )}
            role="menuitem"
            onClick={() => {
              if (contextMenu.revealTarget) void getDesktopBridge()?.workspace.revealFile(contextMenu.revealTarget)
              setContextMenu(null)
            }}
          >
            <IconFolderOpen size={15} stroke={1.9} aria-hidden="true" />
            {t('generationCommon.nodeTag.revealFile')}
          </button>
          <button
            type="button"
            className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-caption text-workbench-danger hover:bg-workbench-danger-soft"
            role="menuitem"
            onClick={() => {
              void handleDeleteAsset(contextMenu.asset)
            }}
          >
            <IconTrash size={15} stroke={1.9} aria-hidden="true" />
            {t('assetLibrary.delete')}
          </button>
        </div>
      ) : null}
    </div>
  )
}
