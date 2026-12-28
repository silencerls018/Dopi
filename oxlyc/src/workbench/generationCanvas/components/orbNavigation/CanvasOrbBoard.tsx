import { uiText } from '../../../../../electron/i18n/uiText'
import { InlineEditableTitle } from '../../nodes/render/EditableNodeTitle'
import { toast } from '../../../../ui/toast'
import { renameManagedAudioAsset } from '../../../assets/renameAudioAsset'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { AssetBrowserThumb } from '../../../assets/AssetBrowserThumb'
import { AssetPreviewDialog } from '../../../assets/AssetPreviewDialog'
import { useAudioTrimDialog } from '../../../assets/useAudioTrimDialog'
import { AudioActionsButton } from '../../../assets/AudioAssetActions'
import { useAssetVoiceClone } from '../../../assets/useAssetVoiceClone'
import { audioAssetPaletteKey, selectedAudioAssets, type AssetRef } from '../../../assets/assetTypes'
import { useAssetBrowserPool } from '../../../assets/useAssetBrowserPool'
import { useAssetDeletion } from '../../../assets/useAssetDeletion'
import { filterAndSortBrowserAssets, type AssetBrowserTab } from '../../../assets/assetBrowserModel'
import { AudioWaveformPlayer } from '../../../../media/AudioWaveformPlayer'
import { localAssetSource } from '../../../../media/oxlycLocalAssetUrl'
import { DotMatrixIcon, type DotMatrixIconName } from '../../../../ui/app-shell/DotMatrixIcon'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'
import { useCanvasPerformanceStore } from '../../../../media/canvasPerformanceStore'
import { CanvasStarfieldBackground } from '../CanvasStarfieldBackground'
import { selectionDotSize, useSelectionFocusMode } from '../selectionFocusPreference'
import { CANVAS_BACKGROUND_COLOR_VALUES, DEFAULT_CANVAS_APPEARANCE, isStarfieldActive, type CanvasAppearance } from '../canvasAppearancePreference'
import { collectOrbAssets, ORB_MEDIA_FILTERS } from './orbGalleryModel'
import { applyAudioClassifications, useAudioClassifications } from '../../../assets/audioClassifications'
import { prepareOrbImageEdit } from './orbAssetActions'
import { OrbAssetMenu, type OrbAssetMenuState } from './OrbAssetMenu'
import { layoutOrbBoard, orbBoardKey, orbNodeInView, zoomOrbBoard } from './orbBoardModel'
import { useOrbBoard } from './useOrbBoard'
import type { AudioRevealTarget } from '../../../assets/audioSaveFeedback'
import { useSavedAudioView } from './useSavedAudioView'
import { useAudioLibraryArrivals } from './useAudioLibraryArrivals'
import { useAudioBoardCreation } from './useAudioBoardCreation'
import { useHoverMediaPreview } from '../../../../media/useHoverMediaPreview'
import { ORB_LABELS, type OrbView } from './orbPreferences'
import './orbBoard.css'

const AUDIO_FILTERS = [{ key: 'audio', get label() { return uiText('allAudio') } }, { key: 'music', get label() { return uiText('music') } }, { key: 'voice', get label() { return uiText('vocals') } }, { key: 'sound', get label() { return uiText('soundEffect') } }, { key: 'otherAudio', get label() { return uiText('unclassified') } }] as const
const FILTER_ICONS: Partial<Record<AssetBrowserTab, DotMatrixIconName>> = {
  all: 'project-library', image: 'media-image', video: 'preview', audio: 'media-audio',
  music: 'music', voice: 'media-audio', sound: 'generation', otherAudio: 'assets',
}
export function CanvasOrbBoard({ view, audioLibrary = false, revealRequest, appearance = DEFAULT_CANVAS_APPEARANCE, onBack }: {
  view: Exclude<OrbView, 'all'>; audioLibrary?: boolean; appearance?: CanvasAppearance; onBack: () => void
  revealRequest?: AudioRevealTarget
}): React.JSX.Element {
  const nodes = useGenerationCanvasStore((s) => s.nodes)
  const canvases = useProjectCanvasStore((s) => s.canvases)
  const activeId = useProjectCanvasStore((s) => s.activeCanvasId)
  const projectId = useProjectCanvasStore((s) => s.projectId)
  const audioNames = useProjectCanvasStore((s) => s.audioAssetNames)
  const { assets: projectAssets, loading, refresh } = useAssetBrowserPool(view === 'assets' ? projectId : null)
  const [pendingAudio, setPendingAudio] = React.useState<AssetRef[]>([])
  const deleteAssets = useAssetDeletion(projectId, refresh, setPendingAudio)
  const tags = useAudioClassifications(projectId)
  const assets = React.useMemo(() => {
    const collected = collectOrbAssets(nodes, canvases, activeId, view)
    const items = view === 'assets' ? projectAssets : applyAudioClassifications(collected, tags, projectId)
    // The same recording can switch from a node result to a file row while the OS recycles it.
    const pending = new Set(pendingAudio.map(asset => localAssetSource(asset.renderUrl)))
    const available = pending.size ? items.filter(asset => !pending.has(localAssetSource(asset.renderUrl))) : items
    return available.map(asset => asset.kind === 'audio' && asset.isHistoricalResult && audioNames[asset.renderUrl]
      ? { ...asset, name: audioNames[asset.renderUrl] } : asset)
  }, [nodes, canvases, activeId, view, projectAssets, tags, projectId, audioNames, pendingAudio])
  const [filter, setFilter] = React.useState<AssetBrowserTab>(audioLibrary ? 'audio' : 'all')
  const filtered = React.useMemo(() => filterAndSortBrowserAssets(assets, { tab: filter, query: '' }), [assets, filter])
  const arrivals = useAudioLibraryArrivals(audioLibrary ? projectId : null, revealRequest)
  return <OrbBoardContent key={filter} view={view} appearance={appearance} onBack={onBack} projectId={projectId} arrivals={arrivals}
    deleteAssets={deleteAssets} deletingAudio={pendingAudio.length}
    audioLibrary={audioLibrary} assets={filtered} allAssets={assets} filter={filter} onFilter={setFilter} loading={view === 'assets' && loading} refresh={refresh} />
}

function OrbBoardContent({ view, audioLibrary, appearance, onBack, projectId, assets, allAssets, filter, onFilter, loading, refresh, arrivals, deleteAssets, deletingAudio }: {
  view: Exclude<OrbView, 'all'>; appearance: CanvasAppearance; onBack: () => void; projectId: string
  audioLibrary: boolean; assets: AssetRef[]; allAssets: AssetRef[]; filter: AssetBrowserTab; onFilter: (filter: AssetBrowserTab) => void; loading: boolean
  refresh: () => void
  deleteAssets: ReturnType<typeof useAssetDeletion>
  deletingAudio: number
  arrivals: ReturnType<typeof useAudioLibraryArrivals>
}): React.JSX.Element {
  const { t } = useTranslation()
  const tabs = audioLibrary ? AUDIO_FILTERS : ORB_MEDIA_FILTERS
  const label = audioLibrary ? '声音' : ORB_LABELS[view]
  const performanceMode = useCanvasPerformanceStore((s) => s.enabled)
  const selectionFocus = useSelectionFocusMode()
  const board = useOrbBoard(orbBoardKey(projectId, view, filter), assets, view)
  const { request: revealRequest, markers, onImported } = arrivals
  const creation = useAudioBoardCreation({ enabled: audioLibrary, stageRef: board.stage, zoomRef: board.zoomRef,
    offsetRef: board.offsetRef, clearSelection: board.clearSelection, onCreated: onBack, filter, onImported })
  const layout = board.layout
  const visible = React.useMemo(() => layout.nodes.filter((n) => orbNodeInView(n.position, board.state, board.size, n)), [layout.nodes, board.state, board.size])
  const [preview, setPreview] = React.useState<AssetRef | null>(null)
  const [menu, setMenu] = React.useState<OrbAssetMenuState | null>(null)
  const selectedAssets = React.useMemo(() => assets.filter(asset => board.selected.has(asset.id)), [assets, board.selected])
  const deletionTargets = (id?: string) => id && !board.selected.has(id)
    ? assets.filter(asset => asset.id === id)
    : selectedAssets
  const trim = useAudioTrimDialog(projectId, refresh)
  const clone = useAssetVoiceClone(projectId)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const renameAudio = async (asset: AssetRef, value: string) => {
    const canvasId = asset.canvasId || useProjectCanvasStore.getState().activeCanvasId
    if (value) {
      try { await renameManagedAudioAsset(projectId, canvasId, asset, value) }
      catch (error) { toast(error instanceof Error ? error.message : String(error), 'error') }
    }
  }
  const removeAssets = async (targets: AssetRef[]) => {
    setMenu(null)
    const deleted = new Set(await deleteAssets(targets))
    if (!deleted.size) return
    setPreview(current => current && deleted.has(current.id) ? null : current)
    board.setSelected(current => new Set([...current].filter(id => !deleted.has(id))))
  }
  const hoverPreview = React.useCallback((hovered: Element) => {
    const node = hovered.closest<HTMLElement>('[data-orb-node]')
    const asset = assets.find(item => item.id === node?.dataset.orbNode)
    if (!asset) return null
    if (asset.kind === 'audio') {
      const toggle = node?.querySelector<HTMLButtonElement>('.audio-waveform-toggle')
      return toggle ? () => toggle.click() : null
    }
    return () => setPreview(asset)
  }, [assets])
  const hoverPreviewRef = useHoverMediaPreview<HTMLDivElement>(preview || menu || trim.active || clone.active || creation.contextNodeMenu ? null : hoverPreview)
  const filterRail = React.useRef<HTMLElement>(null)
  useSavedAudioView({ request: revealRequest, board, filterRail, allAssets, filter, onFilter, loading, refresh })
  const closeMenu = React.useCallback(() => setMenu(null), [])
  const openCanvasNode = (nodeId: string) => {
    closeMenu()
    onBack()
    requestAnimationFrame(() => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId } })))
  }
  const editImage = (asset: AssetRef) => {
    const nodeId = prepareOrbImageEdit(asset)
    if (nodeId) openCanvasNode(nodeId)
  }
  const zoomAtCenter = (zoom: number) => board.update(zoomOrbBoard(board.current.current, zoom, { x: board.size.width / 2, y: board.size.height / 2 }))
  const fitted = (nextLayout = layout) => {
    if (!nextLayout.nodes.length) return board.current.current
    const minX = Math.min(...nextLayout.nodes.map((n) => n.position.x)), minY = Math.min(...nextLayout.nodes.map((n) => n.position.y)) - 36
    const width = Math.max(...nextLayout.nodes.map((n) => n.position.x + n.width)) - minX
    const height = Math.max(...nextLayout.nodes.map((n) => n.position.y + n.height)) - minY
    const left = (filterRail.current?.offsetLeft ?? 12) + (filterRail.current?.offsetWidth ?? 112) + 24
    const top = (filterRail.current?.offsetTop ?? 96) + 24
    const zoom = Math.max(.12, Math.min(1, (board.size.width - left - 32) / width, (board.size.height - top - 72) / height))
    return { ...board.current.current, zoom, offset: { x: left - minX * zoom, y: top - minY * zoom } }
  }
  const tidy = () => board.commit({ ...fitted(layoutOrbBoard(assets, view, {})), positions: {} })
  const isControl = (target: EventTarget) => (target as Element).closest('button, input, textarea, select, [contenteditable], [role=textbox], audio, video, [data-board-controls], [role=dialog], [role=menu]')
  const starfield = isStarfieldActive(appearance, performanceMode)
  return <div className="canvas-orb-board" data-canvas-orb-board={audioLibrary ? 'audio' : view} data-canvas-pointer-lock="true" data-background={appearance.style}
    style={{ '--orb-board-background': CANVAS_BACKGROUND_COLOR_VALUES[appearance.color],
      '--audio-canvas-zoom': board.state.zoom,
      '--selection-dot-size': selectionDotSize(selectionFocus, board.state.zoom),
      '--orb-board-grid': `${24 * board.state.zoom}px`, backgroundPosition: `${board.state.offset.x}px ${board.state.offset.y}px` } as React.CSSProperties}>
    {starfield && <CanvasStarfieldBackground mode={appearance.starfieldStyle} zoom={board.state.zoom} offset={board.state.offset} />}
    <div ref={board.stage} className="orb-board-viewport" tabIndex={0} role="region" aria-label={uiText('canvas', { value1: label })}
    data-selection-focus={selectionFocus}
    {...creation.dropHandlers}
    onPointerDownCapture={(e) => {
      if (!isControl(e.target) && !(e.target as Element).closest('[data-orb-node]') && creation.prepareContextMenuPointerDown(e)) { e.stopPropagation(); return }
      if (board.stage.current?.hasAttribute('data-space-pan') || !isControl(e.target)) board.interactions.onPointerDownCapture(e)
    }}
    onPointerDown={(e) => { if (!isControl(e.target)) { e.currentTarget.focus({ preventScroll: true }); board.interactions.onPointerDown(e) } }}
    onPointerMove={(e) => { creation.handleContextMenuPointerMove(e); if (!isControl(e.target)) board.interactions.onPointerMove(e); board.move(e) }}
    onPointerUp={(e) => {
      board.interactions.onPointerUp(e); board.end()
      if (audioLibrary) creation.finishContextMenuPointerUp(e, board.interactions.shouldSuppressContextMenu)
    }}
    onPointerCancel={(e) => { board.interactions.onPointerCancel(e); board.end() }} onLostPointerCapture={board.end}
    onDoubleClick={(e) => { if (!isControl(e.target)) board.interactions.handleDoubleClick(e) }}
    onContextMenu={(e) => { creation.handleStageContextMenu(e); e.preventDefault(); e.stopPropagation() }}
    onKeyDown={(e) => {
      if (preview || menu || trim.active || clone.active || (e.target as Element).closest('input, textarea, [contenteditable], [role=textbox]')) return
      if ((audioLibrary || view === 'assets') && !isControl(e.target) && e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault(); e.stopPropagation()
        if (!e.repeat) {
          const focusedId = (e.target as Element).closest<HTMLElement>('[data-orb-node]')?.dataset.orbNode
          void removeAssets(deletionTargets(focusedId))
        }
        return
      }
      if (e.key === 'Escape') { e.stopPropagation(); board.end(); onBack() }
      if ((e.ctrlKey || e.metaKey) && ['z', 'y', 'a'].includes(e.key.toLowerCase())) {
        e.preventDefault(); e.stopPropagation()
        if (e.key.toLowerCase() === 'a') {
          board.stage.current?.focus({ preventScroll: true })
          board.setSelected(new Set(assets.map((asset) => asset.id)))
        } else if (e.key.toLowerCase() === 'y' || e.shiftKey) board.redo()
        else board.undo()
      }
      if ((e.ctrlKey || e.metaKey) && ['+', '=', '-'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); zoomAtCenter(board.state.zoom * (e.key === '-' ? .8 : 1.25)) }
    }}>
    <header ref={filterRail} className="orb-board-header" data-board-controls="true" data-canvas-wheel-lock="true">
      <div className="orb-board-title"><h2>{label}</h2>
        <span aria-live="polite" data-board-selection-count={selectedAssets.length || undefined}>
          {selectedAssets.length ? t('assetLibrary.picker.selectedCount', { count: selectedAssets.length }) :
            <>{assets.length} {uiText('items')}{loading ? uiText('loading') : ''}</>}
        </span>
      </div>
      <div className="orb-board-tabs" role="tablist" aria-label={uiText('contentType', { value1: label })} aria-orientation="vertical">
        {tabs.map(({ key, label }, index) => <button key={key} type="button" role="tab" aria-selected={filter === key}
          tabIndex={filter === key ? 0 : -1} onClick={() => onFilter(key)}
          onKeyDown={(event) => {
            const offset = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 0
            if (!offset && event.key !== 'Home' && event.key !== 'End') return
            event.preventDefault(); event.stopPropagation()
            const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + offset + tabs.length) % tabs.length
            onFilter(tabs[next].key)
            requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('[data-canvas-orb-board] [role=tab][aria-selected=true]')?.focus())
          }}><DotMatrixIcon name={FILTER_ICONS[key] ?? 'assets'} size={22} /><span>{label}</span><small>{filterAndSortBrowserAssets(allAssets, { tab: key, query: '' }).length}</small></button>)}
      </div>
    </header>
    <div ref={hoverPreviewRef} className="orb-board-world" data-orb-board-world="true" style={{ transform: `translate(${board.state.offset.x}px, ${board.state.offset.y}px) scale(${board.state.zoom})` }}>
      {layout.headings.map((heading) => <h3 key={heading.key} className="orb-board-heading" style={{ top: heading.y }}>{heading.label}</h3>)}
      {visible.map(({ asset, position, width, height }) => <article key={asset.id} className="orb-board-node" data-orb-node={asset.id} data-kind={asset.kind} data-selected={board.selected.has(asset.id)}
        data-audio-arrival={markers.get(asset.renderUrl)}
        data-selection-dimmed={selectedAssets.length > 0 && !board.selected.has(asset.id) || undefined}
        tabIndex={0} aria-label={asset.name}
        style={{ left: position.x, top: position.y, width, height }}
        onPointerDownCapture={e => {
          if (e.button !== 0 || !(e.shiftKey || e.ctrlKey || e.metaKey) || (e.target as Element).closest('input')) return
          e.preventDefault(); e.stopPropagation()
          board.stage.current?.focus({ preventScroll: true })
          board.setSelected(ids => {
            const next = new Set(ids)
            if (next.has(asset.id)) next.delete(asset.id)
            else next.add(asset.id)
            return next
          })
        }}
        onClickCapture={e => { if (e.shiftKey || e.ctrlKey || e.metaKey) { e.preventDefault(); e.stopPropagation() } }}
        onPointerDown={(e) => { if (!(e.target as Element).closest('button, audio, video, [data-board-controls]')) board.begin(e, { id: asset.id, position }) }}
        onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); if (!board.interactions.shouldSuppressContextMenu()) setMenu({ asset, x: event.clientX, y: event.clientY }) }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault(); event.stopPropagation()
            const rect = event.currentTarget.getBoundingClientRect(); setMenu({ asset, x: rect.x + 20, y: rect.y + 30 })
          }
          if (event.key === 'Enter') {
            event.stopPropagation()
            if (asset.kind === 'audio') event.currentTarget.querySelector<HTMLButtonElement>('.audio-waveform-toggle')?.click()
            else setPreview(asset)
          }
        }}
        onDoubleClick={(e) => {
          e.stopPropagation()
          if (asset.kind !== 'audio' && !(e.target as Element).closest('button')) setPreview(asset)
        }}>
        {markers.has(asset.renderUrl) && <span className="orb-audio-arrival-label" role="status">
          {t(`assetLibrary.arrival.${markers.get(asset.renderUrl)!}`)}
        </span>}
        {asset.kind !== 'audio' && <div className="orb-board-node-title">{asset.name}</div>}
        <div className="orb-board-node-media"><div className="h-full" data-focus-body="preview">
          {asset.kind === 'audio' ? <AudioWaveformPlayer canvasDrag url={asset.renderUrl} title={asset.name}
          canvasActive={board.selected.has(asset.id)} onCanvasActivate={() => board.setSelected(new Set([asset.id]))}
          paletteKey={audioAssetPaletteKey(asset)} titleEditor={<span className="audio-waveform-name" data-board-controls="true">
          <InlineEditableTitle value={asset.name} label={t('assetLibrary.renameAudio') + ' · ' + asset.name} beginEditing={editingId === asset.id}
            onFinish={() => setEditingId(null)} onSave={value => void renameAudio(asset, value)} />
        </span>} actions={<AudioActionsButton name={asset.name} expanded={menu?.asset.id === asset.id}
          onOpen={(x, y) => setMenu(current => current?.asset.id === asset.id ? null : { asset, x, y })} />} />
          : <AssetBrowserThumb asset={asset} active playSize={28} />}
        </div></div>
        {asset.kind !== 'audio' && <footer><span>{asset.kind === 'image' ? uiText('image') : uiText('video')}</span><div>
          {asset.kind === 'image' && <button type="button" onClick={() => editImage(asset)} title={uiText('editOnTheMainCanvasHistoricalImagesWill')} aria-label={uiText('editImage', { value1: asset.name })}>{uiText('edit')}</button>}
          <button type="button" onClick={() => setPreview(asset)} aria-label={uiText('preview', { value1: asset.name })}>{uiText('preview2')}</button></div></footer>}
      </article>)}
    </div>
    {board.interactions.marqueeRect && <div className="orb-board-marquee" style={board.interactions.marqueeRect} />}
    {deletingAudio > 0 && <div role="status" className="orb-board-deleting" data-board-deleting={deletingAudio}>
      {t('assetLibrary.deletingAudio', { count: deletingAudio })}
    </div>}
    {!deletingAudio && !assets.length && <p className="orb-board-empty">{loading ? uiText('loadingProjectAssets') : filter !== 'all' ? uiText('noYet', { value1: tabs.find((item) => item.key === filter)?.label }) : view === 'assets' ? uiText('importedAssetsAndCanvasContentAppearHereIncluding') : uiText('completedImagesVideosAndAudioAppearHereAutomatically')}</p>}
    <nav className="orb-board-controls" data-board-controls="true" data-canvas-wheel-lock="true" aria-label={uiText('canvasView')}>
      <button type="button" onClick={() => zoomAtCenter(board.state.zoom * .8)} aria-label={uiText('shrink')}>−</button>
      <button type="button" onClick={() => zoomAtCenter(1)}>{Math.round(board.state.zoom * 100)}%</button>
      <button type="button" onClick={() => zoomAtCenter(board.state.zoom * 1.25)} aria-label={uiText('zoomIn')}>+</button>
      <button type="button" disabled={!assets.length} onClick={() => board.update(fitted())}>{uiText('fitCanvas')}</button>
      <button type="button" disabled={!assets.length} onClick={tidy} title={uiText('rearrangeCurrentContentByMediaType')}><DotMatrixIcon name="project-library" size={16} />{uiText('tidyCanvas')}</button>
      <button type="button" disabled={!board.canUndo} onClick={board.undo} title={uiText('undoPositionChangeCtrlZ')} aria-label={uiText('undoPositionChange')}><DotMatrixIcon name="rotate-left" size={16} /></button>
      <button type="button" disabled={!board.canRedo} onClick={board.redo} title={uiText('redoPositionChangeCtrlShiftZ')} aria-label={uiText('redoPositionChange')}><DotMatrixIcon name="rotate-right" size={16} /></button>
      <button type="button" onClick={onBack}>{audioLibrary ? uiText('audioCreationCanvas') : uiText('returnToMainCanvas')}</button>
    </nav>
    {preview && <AssetPreviewDialog asset={preview} onClose={() => setPreview(null)} />}
    {trim.dialog}
    {clone.dialog}
    {menu && <OrbAssetMenu menu={menu} joinClips={selectedAudioAssets(assets, board.selected, menu.asset.id)} projectId={projectId} onJoined={refresh} onClose={closeMenu} onPreview={setPreview} onEdit={editImage}
      onClone={clone.open} onModelDraft={audioLibrary ? openCanvasNode : undefined}
      onRename={asset => setEditingId(asset.id)} deleteCount={deletionTargets(menu.asset.id).length}
      onDelete={audioLibrary || view === 'assets' ? asset => void removeAssets(deletionTargets(asset.id)) : undefined} onTrimAudio={trim.open} />}
    {creation.content}
    </div>
  </div>
}
