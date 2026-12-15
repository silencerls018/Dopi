// 画布左下角导航竖列（navigation-stack）：小地图 + 缩放条 + 显隐开关，从 GenerationCanvas 抽出
// 以守住外壳 ≤800 行（R9）。容器负责定位（absolute left-4 bottom-3），minimap 改 relative 靠它定位。
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconEyeOff, IconFocusCentered, IconLayoutGrid, IconMap, IconRotate, IconRoute, IconRouteOff } from '@tabler/icons-react'
import { TooltipProvider } from '../../../design'
import { cn } from '../../../utils/cn'
import { CanvasMinimap, MINIMAP_MIN_NODES } from './CanvasMinimap'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'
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
  batchPlanOverlay?: React.ReactNode
  canvasAppearance: CanvasAppearance
  onCanvasAppearanceChange: (next: CanvasAppearance) => void
  onAdjustBackgroundView?: () => void
}

function CanvasTidyMenu({ onTidy }: { onTidy: (mode: TidyLayoutMode) => void }): JSX.Element {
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
    <div ref={rootRef} className="relative inline-flex">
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
  batchPlanOverlay,
  canvasAppearance,
  onCanvasAppearanceChange,
  onAdjustBackgroundView,
}: CanvasNavigationStackProps): JSX.Element {
  const { t } = useTranslation()
  const hasMinimapContent = nodes.length >= MINIMAP_MIN_NODES
  const showMinimap = minimapVisible && hasMinimapContent
  const MinimapToggleIcon = showMinimap ? IconEyeOff : IconMap

  return (
    <>
      <div
        className="generation-canvas-v2__background-controls absolute right-4 bottom-3 z-[20] inline-flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-1 rounded-oxlyc border border-workbench-border bg-oxlyc-paper p-1 shadow-workbench-sm pointer-events-auto"
        onPointerDown={(event) => event.stopPropagation()}
      >
        {batchGenerateDock}
        {batchGenerateDock ? <span className="mx-0.5 h-4 w-px bg-workbench-border" aria-hidden="true" /> : null}
        <TooltipProvider delayDuration={250} disableHoverableContent>
          <CanvasStarfieldControl appearance={canvasAppearance} onChange={onCanvasAppearanceChange} />
          <CanvasAppearanceControl appearance={canvasAppearance} onChange={onCanvasAppearanceChange} onAdjustBackgroundView={onAdjustBackgroundView} />
        </TooltipProvider>
      </div>
    <div
      className={cn(
        'generation-canvas-v2__navigation-stack',
        'absolute left-4 bottom-3 z-[8] max-w-[calc(100%-2rem)] flex flex-col items-start gap-2 pointer-events-none',
      )}
      aria-label={t('generationCommon.navigation.aria')}
    >
      {showMinimap ? (
        <CanvasMinimap
          nodes={nodes}
          selectedIds={selectedIds}
          zoom={zoom}
          offset={offset}
          stageSize={stageSize}
          onJumpToCanvasPoint={onJumpToCanvasPoint}
        />
      ) : null}
      {batchPlanOverlay}
      <div
        className={cn(
          'generation-canvas-v2__zoom-bar',
          'inline-flex items-center gap-[2px] pointer-events-auto',
          'min-h-9 p-1 border border-workbench-border rounded-oxlyc',
          'bg-oxlyc-paper shadow-workbench-sm',
        )}
        aria-label={t('generationCommon.navigation.zoomControls')}
      >
        <TooltipProvider delayDuration={250} disableHoverableContent>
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
          <CanvasNavigationTooltipButton label={t('generationCommon.navigation.resetView')} onClick={onResetView}>
            <IconRotate size={15} stroke={1.8} aria-hidden="true" />
          </CanvasNavigationTooltipButton>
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
          {!readOnly ? <CanvasTidyMenu onTidy={onTidy} /> : null}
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
        </TooltipProvider>
      </div>
    </div>
    </>
  )
}
