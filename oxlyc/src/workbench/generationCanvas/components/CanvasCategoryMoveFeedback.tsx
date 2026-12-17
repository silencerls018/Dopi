import React from 'react'
import { createPortal } from 'react-dom'
import { IconPhoto, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { CATEGORY_MOVE_EVENT, focusCategoryNode, type CategoryMoveNotice } from './categoryMoveFeedback'
import './categoryMoveFeedback.css'

type Arrival = CategoryMoveNotice & { tab: HTMLElement | null; sequence: number }
const FLIGHT_MS = 510

function Miniature({ image }: { image?: HTMLCanvasElement }) {
  const paint = React.useCallback((canvas: HTMLCanvasElement | null) => {
    if (image && canvas) canvas.getContext('2d')?.drawImage(image, 0, 0)
  }, [image])
  return <span className="category-arrival-thumb" aria-hidden>
    {image ? <canvas ref={paint} width={image.width} height={image.height} /> : <IconPhoto size={18} />}
  </span>
}

function Flight({ arrival }: { arrival: Arrival }) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el || !arrival.tab?.isConnected || !el.parentElement) return
    const area = el.parentElement.getBoundingClientRect()
    const target = (arrival.tab.querySelector('.canvas-category-orb') ?? arrival.tab).getBoundingClientRect()
    const from = arrival.origin
    const x = Math.max(0, Math.min(area.width, from.left + from.width / 2 - area.left))
    const y = Math.max(0, Math.min(area.height, from.top + from.height / 2 - area.top))
    const dx = target.left + target.width / 2 - area.left - x
    const dy = target.top + target.height / 2 - area.top - y
    const lift = Math.min(85, Math.abs(dx) * .22, Math.max(0, -dy * .42))
    // Sample one quadratic arc. Only this small layer animates, never the graph or viewport.
    const frames = Array.from({ length: 17 }, (_, i) => {
      const t = i / 16
      const cx = x + dx * t
      const cy = y + dy * t - 4 * lift * t * (1 - t)
      const start = Math.max(.65, Math.min(3.5, Math.min(from.width, from.height) / 64))
      const scale = .22 + .8 * (1 - t) + (start - 1.02) * (1 - t) ** 6
      return {
        transform: `translate3d(${cx}px, ${cy}px, 0) translate(-50%, -50%) scale(${scale})`,
        opacity: Math.min(1, (1 - t) * 6),
      }
    })
    const animation = el.animate(frames, { duration: FLIGHT_MS, easing: 'cubic-bezier(.28,.06,.35,1)' })
    return () => animation.cancel()
  }, [arrival])
  return <div ref={ref} className="category-arrival-flight" aria-hidden>
    <Miniature image={arrival.thumbnail} />
  </div>
}

function MoveNotice({ arrival, dismiss }: { arrival: Arrival; dismiss: () => void }) {
  const { t } = useTranslation()
  const [paused, setPaused] = React.useState(false)
  const [undoable, setUndoable] = React.useState(arrival.canUndo)
  const { tab, clearedOnly, nodeId, categoryId, categoryLabel, title, count, skipped, canUndo } = arrival
  const fly = !!tab && !matchMedia('(prefers-reduced-motion: reduce)').matches
  const delay = { '--arrival-delay': fly ? `${FLIGHT_MS - 90}ms` : '0ms' } as React.CSSProperties
  React.useEffect(() => {
    if (paused) return
    const timer = window.setTimeout(dismiss, 5500)
    return () => window.clearTimeout(timer)
  }, [dismiss, paused])
  React.useEffect(() => {
    const check = () => {
      if (canUndo()) return
      const node = useGenerationCanvasStore.getState().nodes.find(item => item.id === nodeId)
      if (!node || (node.categoryId || 'shots') !== categoryId || clearedOnly) dismiss()
      else setUndoable(false)
    }
    check()
    // Journal events are appended just after the store mutation.
    return useGenerationCanvasStore.subscribe((state, old) => {
      if (state.persistRevision !== old.persistRevision) queueMicrotask(check)
    })
  }, [canUndo, categoryId, clearedOnly, dismiss, nodeId])

  const name = count > 1 ? t('generationCommon.nodeTag.count', { count }) : title || t('generationCommon.node.unnamed')
  return <div className="category-arrival" style={delay} data-with-nav={!!tab || clearedOnly}>
    {fly && <Flight arrival={arrival} />}
    {tab && createPortal(<span aria-hidden className="category-arrival-pulse" style={delay}>
      <span>+{count}</span>
    </span>, tab)}
    <div className="category-arrival-notice" data-testid="category-move-feedback" data-canvas-pointer-lock="true"
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
      onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
      <Miniature image={arrival.thumbnail} />
      <div className="category-arrival-copy" role="status" aria-live="polite">
        <div><strong title={count === 1 ? arrival.originalTitle || name : name}>{name}</strong>
          {clearedOnly ? t('generationCommon.nodeTag.cleared') : <>{t('generationCommon.nodeTag.movedTo')}<b title={categoryLabel}>{categoryLabel}</b></>}
        </div>
        {arrival.previousCopy && <small>{t('generationCommon.nodeTag.previousCopy')}</small>}
        {skipped > 0 && <small>{t('generationCommon.nodeTag.skipped', { count: skipped })}</small>}
      </div>
      {!clearedOnly && <button type="button" className="category-arrival-view"
        onClick={() => { dismiss(); focusCategoryNode(nodeId) }}>{t('generationCommon.nodeTag.view')}</button>}
      {undoable && <button type="button" onClick={() => {
        if (canUndo()) useGenerationCanvasStore.getState().undo()
        dismiss()
      }}>{t('common.undo')}</button>}
      <button type="button" className="category-arrival-close" aria-label={t('common.close')} onClick={dismiss}>
        <IconX size={14} aria-hidden />
      </button>
    </div>
  </div>
}

// The menu and its source node unmount on move. Keep the feedback on the originating
// canvas, including focus mode where the category strip itself is hidden.
export function CanvasCategoryMoveFeedback({ stageRef }: { stageRef: React.RefObject<HTMLDivElement | null> }) {
  const [arrival, setArrival] = React.useState<Arrival | null>(null)
  const dismiss = React.useCallback(() => setArrival(null), [])
  React.useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    let sequence = 0
    const show = (event: Event) => {
      const notice = (event as CustomEvent<CategoryMoveNotice>).detail
      const tab = !notice.clearedOnly && stage.parentElement?.querySelector<HTMLElement>(
        `.canvas-category-item[data-category-id="${CSS.escape(notice.categoryId)}"]`) || null
      tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      setArrival({ ...notice, tab, sequence: ++sequence })
    }
    stage.addEventListener(CATEGORY_MOVE_EVENT, show)
    return () => stage.removeEventListener(CATEGORY_MOVE_EVENT, show)
  }, [stageRef])
  return arrival ? <MoveNotice key={arrival.sequence} arrival={arrival} dismiss={dismiss} /> : null
}
