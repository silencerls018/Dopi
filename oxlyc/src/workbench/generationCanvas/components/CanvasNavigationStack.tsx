// 小地图和批量计划留在上方，缩放工具与场次导航始终共用一行。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconEyeOff, IconFocusCentered, IconLayoutGrid, IconMap, IconRotate, IconRoute, IconRouteOff } from '@tabler/icons-react'
import { TooltipProvider } from '../../../design'
import { cn } from '../../../utils/cn'
import { CanvasMinimap, MINIMAP_MIN_NODES } from './CanvasMinimap'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'
import { CanvasNavigationTools } from './CanvasNavigationTools'
import { CanvasSceneSwitcher } from './CanvasSceneSwitcher'
import { useCanvasNavigationDock } from './useCanvasNavigationDock'
import './canvasNavigationDock.css'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { CanvasGenerationSettings } from './CanvasGenerationSettings'
import { CanvasStarfieldControl } from './CanvasStarfieldControl'
import { CanvasAppearanceControl } from './CanvasAppearanceControl'
import type { CanvasAppearance } from './canvasAppearancePreference'
import type { TidyLayoutMode } from '../store/tidyCanvasLayout'

type CanvasNavigationStackProps = {
  readOnly: boolean
  nodes: GenerationCanvasNode[]
  selectedIds: Set<string>
  newNodeIds?: ReadonlySet<string>
  zoom: number
  zoomPercent: number
  offset: { x: number; y: number }
  stageSize: { width: number; height: number }
  minimapVisible: boolean
  onToggleMinimap: () => void
  allEdgesVisible: boolean
  onToggleEdges: () => void
  onJumpToCanvasPoint: (point: { x: number; y: number }) => void
  onFitView: () => void
  onResetView: () => void
  onTidy: (mode: TidyLayoutMode) => void
  onZoomTo: (nextZoom: number) => void
  batchGenerateDock?: React.ReactNode
  stickerControl?: React.ReactNode
  canvasAppearance: CanvasAppearance
  onCanvasAppearanceChange: (next: CanvasAppearance) => void
  onAdjustBackgroundView?: () => void
}

function CanvasTidyMenu({ onTidy }: { onTidy: (mode: TidyLayoutMode) => void }): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const rootRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!open) return
    rootRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus({ preventScroll: true })
    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        setOpen(false)
        rootRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus({ preventScroll: true })
      }
      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        const buttons = rootRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
        if (!buttons?.length) return
        event.preventDefault()
        const index = Array.from(buttons).findIndex(button => button === document.activeElement)
        buttons[(index + buttons.length + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length]?.focus()
      }
    }
    document.addEventListener('pointerdown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const choose = React.useCallback((mode: TidyLayoutMode) => {
    setOpen(false)
    rootRef.current?.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')?.focus({ preventScroll: true })
    onTidy(mode)
  }, [onTidy])

  return (
    <div ref={rootRef} className="canvas-navigation-tidy relative inline-flex">
      {open ? (
        <div
          id="canvas-tidy-menu"
          role="menu"
          aria-label={t('generationCommon.navigation.tidyMenuLabel')}
          className={cn(
            'absolute bottom-full left-0 z-30 mb-2 w-[260px] p-1.5',
            'rounded-oxlyc border border-workbench-border bg-oxlyc-paper shadow-workbench-sm',
          )}
        >
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-start gap-2.5 rounded-workbench-control px-2.5 py-2 text-left hover:bg-workbench-hover"
            onClick={() => choose('flow')}
          >
            <IconRoute className="mt-0.5 shrink-0 text-oxlyc-accent" size={17} stroke={1.8} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-oxlyc-ink">{t('generationCommon.navigation.tidyByFlow')}</span>
              <span className="mt-0.5 block text-micro leading-4 text-workbench-muted">{t('generationCommon.navigation.tidyByFlowHint')}</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="mt-1 flex w-full items-start gap-2.5 rounded-workbench-control px-2.5 py-2 text-left hover:bg-workbench-hover"
            onClick={() => choose('type')}
          >
            <IconLayoutGrid className="mt-0.5 shrink-0 text-oxlyc-accent" size={17} stroke={1.8} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-oxlyc-ink">{t('generationCommon.navigation.tidyByType')}</span>
              <span className="mt-0.5 block text-micro leading-4 text-workbench-muted">{t('generationCommon.navigation.tidyByTypeHint')}</span>
            </span>
          </button>
        </div>
      ) : null}
      <CanvasNavigationTooltipButton
        label={t('generationCommon.navigation.tidy')}
        tooltip={t('generationCommon.navigation.tidyHint')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'canvas-tidy-menu' : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <IconLayoutGrid size={15} stroke={1.8} aria-hidden="true" />
      </CanvasNavigationTooltipButton>
    </div>
  )
}

export function CanvasNavigationStack({
  readOnly,
  nodes,
  selectedIds,
  newNodeIds,
  zoom,
  zoomPercent,
  offset,
  stageSize,
  minimapVisible,
  onToggleMinimap,
  allEdgesVisible,
  onToggleEdges,
  onJumpToCanvasPoint,
  onFitView,
  onResetView,
  onTidy,
  onZoomTo,
  batchGenerateDock,
  stickerControl,
  canvasAppearance,
  onCanvasAppearanceChange,
  onAdjustBackgroundView,
}: CanvasNavigationStackProps): React.JSX.Element {
  const { t } = useTranslation()
  const hasMinimapContent = nodes.length >= MINIMAP_MIN_NODES
  const showMinimap = minimapVisible && hasMinimapContent
  const MinimapToggleIcon = showMinimap ? IconEyeOff : IconMap

  const dock = useCanvasNavigationDock(stageSize.width, readOnly)
  const side = (
    <div
      ref={dock.sideRef}
      className={cn(
        'generation-canvas-v2__background-controls inline-flex items-center gap-1 pointer-events-auto',
        !dock.groupSide && 'absolute z-[20] rounded-oxlyc border border-workbench-border bg-oxlyc-paper p-1 shadow-workbench-sm',
      )}
      style={dock.groupSide ? undefined : { right: dock.right, bottom: dock.sideBottom }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        // The appearance popover handles Escape inside its portal. A first
        // Escape after opening it can still land on the trigger.
        const trigger = event.target
        if (event.key !== 'Escape' || !(trigger instanceof HTMLButtonElement) ||
          !trigger.matches('[data-canvas-appearance-trigger][aria-expanded=true]')) return
        event.preventDefault()
        event.stopPropagation()
        trigger.click()
      }}
    >
      {batchGenerateDock}
      {batchGenerateDock ? <span className="mx-0.5 h-4 w-px bg-workbench-border" aria-hidden="true" /> : null}
      <TooltipProvider delayDuration={250} disableHoverableContent>
        <CanvasStarfieldControl appearance={canvasAppearance} onChange={onCanvasAppearanceChange} />
        <CanvasAppearanceControl appearance={canvasAppearance} onChange={onCanvasAppearanceChange} onAdjustBackgroundView={onAdjustBackgroundView} />
      </TooltipProvider>
    </div>
  )

  return (
    <>
      {!dock.groupSide && side}
      <div
        className="generation-canvas-v2__navigation-stack absolute bottom-3 z-[8] max-w-[calc(100%-2rem)] flex flex-col items-start gap-2 pointer-events-none"
        style={{
          left: dock.left,
          '--canvas-tool-panel-limit': `${stageSize.width - 2 * dock.right}px`,
          '--canvas-tool-panel-height': `${stageSize.height - 92}px`,
        } as React.CSSProperties}
        data-orb-controls={dock.orb ? dock.orbOnTop ? 'above' : 'inline' : undefined}
        aria-label={t('generationCommon.navigation.aria')}
      >
        {showMinimap ? (
          <CanvasMinimap
            nodes={nodes}
            selectedIds={selectedIds}
            newNodeIds={newNodeIds}
            zoom={zoom}
            offset={offset}
            stageSize={stageSize}
            onJumpToCanvasPoint={onJumpToCanvasPoint}
          />
        ) : null}
        <div
          className={cn(
            'generation-canvas-v2__zoom-bar',
            'relative inline-flex items-center gap-[2px] pointer-events-auto',
            'min-h-9 p-1 border border-workbench-border rounded-oxlyc',
            'bg-oxlyc-paper shadow-workbench-sm',
          )}
          aria-label={t('generationCommon.navigation.zoomControls')}
        >
          <TooltipProvider delayDuration={250} disableHoverableContent>
            <CanvasNavigationTools
              dock={dock}
              side={side}
              fit={
                <CanvasNavigationTooltipButton
                  label={t('generationCommon.navigation.fitView')}
                  tooltip={
                    nodes.length === 0 ? t('generationCommon.navigation.emptyCanvas') : t('generationCommon.navigation.fitView')
                  }
                  disabled={nodes.length === 0}
                  onClick={onFitView}
                >
                  <IconFocusCentered size={15} stroke={1.8} aria-hidden="true" />
                </CanvasNavigationTooltipButton>
              }
              reset={
                <CanvasNavigationTooltipButton label={t('generationCommon.navigation.resetView')} onClick={onResetView}>
                  <IconRotate size={15} stroke={1.8} aria-hidden="true" />
                </CanvasNavigationTooltipButton>
              }
              zoom={
                <>
                  <input
                    className="w-[78px] accent-workbench-accent"
                    type="range"
                    min="20"
                    max="300"
                    value={zoomPercent}
                    aria-valuetext={zoomPercent + '%'}
                    aria-label={t('generationCommon.navigation.zoomRatio')}
                    onChange={(event) => onZoomTo(Number(event.target.value) / 100)}
                  />
                  <span className="generation-canvas-v2__zoom-value" aria-hidden="true">{zoomPercent}%</span>
                </>
              }
              tidy={!readOnly ? <CanvasTidyMenu onTidy={onTidy} /> : null}
            >
              <CanvasNavigationTooltipButton
                label={
                  showMinimap ? t('generationCommon.navigation.hideMinimap') : t('generationCommon.navigation.showMinimap')
                }
                tooltip={
                  hasMinimapContent
                    ? showMinimap
                      ? t('generationCommon.navigation.hideMinimap')
                      : t('generationCommon.navigation.showMinimap')
                    : t('generationCommon.navigation.minimapThreshold', { count: MINIMAP_MIN_NODES })
                }
                aria-pressed={showMinimap}
                onClick={onToggleMinimap}
              >
                <MinimapToggleIcon size={15} stroke={1.8} aria-hidden="true" />
              </CanvasNavigationTooltipButton>
              <CanvasNavigationTooltipButton
                label={
                  allEdgesVisible
                    ? t('generationCommon.navigation.hideEdges')
                    : t('generationCommon.navigation.showEdges')
                }
                aria-pressed={allEdgesVisible}
                onClick={onToggleEdges}
              >
                {allEdgesVisible
                  ? <IconRouteOff size={15} stroke={1.8} aria-hidden="true" />
                  : <IconRoute size={15} stroke={1.8} aria-hidden="true" />}
              </CanvasNavigationTooltipButton>
              {!readOnly ? <CanvasGenerationSettings /> : null}
              {!readOnly ? stickerControl : null}
            </CanvasNavigationTools>
          </TooltipProvider>
          {!readOnly && <span className="canvas-navigation-divider" aria-hidden="true" />}
          {!readOnly && <CanvasSceneSwitcher availableWidth={dock.availableWidth} />}
        </div>
      </div>
    </>
  )
}
