import React from 'react'
import { createPortal } from 'react-dom'
import { IconPhoto, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../../electron/i18n/uiText'
import { toast } from '../../../ui/toast'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { AUDIO_SAVED_EVENT, AUDIO_REVEAL_EVENT, type SavedAudio, type AudioRevealTarget } from '../../assets/audioSaveFeedback'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { CATEGORY_MOVE_EVENT, focusCategoryNode, type CategoryMoveNotice } from './categoryMoveFeedback'
import './categoryMoveFeedback.css'

type Placement = { tab: HTMLElement | null; sequence: number; origin: DOMRect }
type NodeArrival = Placement & CategoryMoveNotice
type AudioArrival = Placement & { audio: SavedAudio; title: string }
type Arrival = NodeArrival | AudioArrival
const FLIGHT_MS = 510

function Miniature({ arrival }: { arrival: Arrival }) {
  const image = 'thumbnail' in arrival ? arrival.thumbnail : undefined
  const paint = React.useCallback((canvas: HTMLCanvasElement | null) => {
    if (image && canvas) canvas.getContext('2d')?.drawImage(image, 0, 0)
  }, [image])
  if ('audio' in arrival) return <span className="category-arrival-thumb category-arrival-sound" aria-hidden>
    <svg viewBox="0 0 48 32" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
      <path d="M2 16 Q7 16 10 10 T18 16 T26 16 T34 16 T46 16" opacity=".6" />
      <path d="M2 16 C10 16 9 21 14 21 S19 4 24 4 S28 26 33 26 S38 16 46 16" />
      <path d="M2 16 C10 16 10 24 15 24 S19 11 23 11 S30 21 34 21 S39 16 46 16" opacity=".5" />
    </svg>
  </span>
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
    <Miniature arrival={arrival} />
  </div>
}

function MoveDetails({ arrival, dismiss }: { arrival: NodeArrival; dismiss: () => void }) {
  const { t } = useTranslation()
  const [undoable, setUndoable] = React.useState(arrival.canUndo)
  const { clearedOnly, nodeId, categoryId, categoryLabel, title, count, skipped, canUndo } = arrival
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
  return <>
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
  </>
}

function AudioDetails({ arrival, dismiss }: { arrival: AudioArrival; dismiss: () => void }) {
  const { t } = useTranslation()
  const { projectId, url, action } = arrival.audio
  const tag = action !== 'split' && arrival.audio.tag
  const category = uiText(tag === 'music' ? 'music' : tag === 'voice' ? 'vocals' : tag === 'sound' ? 'soundEffect' : 'unclassified')
  const message = action === 'split' ? t('assetLibrary.trim.savedSplit')
    : t(action === 'trim' ? 'assetLibrary.trim.savedTrim' : 'assetLibrary.trim.savedJoin', { category })
  const reveal = () => {
    const nav = arrival.tab?.closest('.canvas-category-navigation')
    const request = new CustomEvent<AudioRevealTarget>(AUDIO_REVEAL_EVENT, {
      detail: { projectId, url, action, ...(action === 'trim' && tag && { preferredTag: tag }) }, cancelable: true,
    })
    if (!nav?.isConnected || nav.dispatchEvent(request)) toast(t('assetLibrary.trim.locateFailed'), 'info')
    dismiss()
  }
  return <>
    <div className="category-arrival-copy" role="status" aria-live="polite">
      <div><strong title={arrival.title}>{arrival.title}</strong></div>
      <small>{message}</small>
    </div>
    {arrival.tab && <button type="button" className="category-arrival-view" onClick={reveal}>{t('generationCommon.nodeTag.view')}</button>}
  </>
}

function MoveNotice({ arrival, dismiss }: { arrival: Arrival; dismiss: () => void }) {
  const { t } = useTranslation()
  const [paused, setPaused] = React.useState(false)
  const { tab } = arrival
  const fly = !!tab && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.documentElement.hasAttribute('data-canvas-performance')
  const delay = { '--arrival-delay': fly ? `${FLIGHT_MS - 90}ms` : '0ms' } as React.CSSProperties
  React.useEffect(() => {
    if (paused) return
    const timer = window.setTimeout(dismiss, 5500)
    return () => window.clearTimeout(timer)
  }, [dismiss, paused])
  return <div className="category-arrival" style={delay} data-with-nav={!!tab || ('clearedOnly' in arrival && arrival.clearedOnly)}>
    {fly && <Flight arrival={arrival} />}
    {tab && createPortal(<span aria-hidden className="category-arrival-pulse" style={delay}>
      <span>+{'audio' in arrival ? 1 : arrival.count}</span>
    </span>, tab)}
    <div className="category-arrival-notice" data-testid={'audio' in arrival ? 'audio-save-feedback' : 'category-move-feedback'} data-canvas-pointer-lock="true"
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
      onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
      <Miniature arrival={arrival} />
      {'audio' in arrival ? <AudioDetails arrival={arrival} dismiss={dismiss} /> : <MoveDetails arrival={arrival} dismiss={dismiss} />}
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
    const saved = (event: Event) => {
      const audio = (event as CustomEvent<SavedAudio>).detail
      const host = stage.parentElement
      if (event.defaultPrevented || !host?.getClientRects().length || audio.projectId !== useProjectCanvasStore.getState().projectId) return
      const tab = host.querySelector<HTMLElement>('.canvas-category-item[data-category-id="audio"]')
      const source = audio.action === 'split'
        ? stage.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(audio.sourceNodeId)}"]`) : null
      const title = audio.action === 'split'
        ? useGenerationCanvasStore.getState().nodes.find(node => node.kind === 'audio' && node.meta?.splitJobId === audio.requestId)?.title : audio.name
      const origin = audio.action === 'split' ? source?.getBoundingClientRect() : audio.origin
      if (!origin || !title) return
      event.preventDefault()
      tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      setArrival({ audio, title, origin, tab, sequence: ++sequence })
    }
    stage.addEventListener(CATEGORY_MOVE_EVENT, show)
    window.addEventListener(AUDIO_SAVED_EVENT, saved)
    return () => {
      stage.removeEventListener(CATEGORY_MOVE_EVENT, show)
      window.removeEventListener(AUDIO_SAVED_EVENT, saved)
    }
  }, [stageRef])
  return arrival ? <MoveNotice key={arrival.sequence} arrival={arrival} dismiss={dismiss} /> : null
}
