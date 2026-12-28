import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { OxlycImage } from '../design/media'
import { DotMatrixIcon } from '../ui/app-shell/DotMatrixIcon'
import { useMediaPreviewSpaceClose } from './useMediaPreviewSpaceClose'
import { boundImagePreview, fitImagePreview, imagePreviewScales, imagePreviewWheelFactor, zoomImagePreview } from './imagePreviewTransform'
import type { ImagePreviewTransform, PreviewPoint, PreviewSize } from './imagePreviewTransform'
import './imagePreviewDialog.css'

type Props = {
  url: string
  title: string
  ariaLabel: string
  /** Open above a workspace already shown with HTMLDialogElement.showModal(). */
  nativeModal?: boolean
  onClose: () => void
  onOpenStateElement?: HTMLElement | null
  overlay?: React.ReactNode
  onToggleInfo?: () => void
  infoVisible?: boolean
}

/** One original-image viewer for canvas nodes, results and the asset library. */
export function ImagePreviewDialog(props: Props): React.JSX.Element {
  // A new source must start at fit, even if the caller reuses this dialog instance.
  return <ImagePreviewContent key={props.url} {...props} />
}

function ImagePreviewContent({ url, title, ariaLabel, nativeModal, onClose, onOpenStateElement, overlay, onToggleInfo, infoVisible }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const root = React.useRef<HTMLDivElement | HTMLDialogElement | null>(null)
  const setRoot = React.useCallback((element: HTMLDivElement | HTMLDialogElement | null) => { root.current = element }, [])
  const portalHost = onOpenStateElement?.ownerDocument.body ?? document.body
  const displayDocument = portalHost.ownerDocument
  const host = displayDocument.defaultView!
  const Root = nativeModal ? 'dialog' : 'div'
  React.useLayoutEffect(() => {
    const element = root.current
    if (!(element instanceof host.HTMLDialogElement)) return
    element.showModal()
    return () => element.close()
  }, [nativeModal, host])
  const surface = React.useRef<HTMLDivElement>(null)
  const callbacks = React.useRef({ onClose, onToggleInfo })
  callbacks.current = { onClose, onToggleInfo }
  const [image, setImage] = React.useState<PreviewSize | null>(null)
  const [viewport, setViewport] = React.useState({ width: host.innerWidth, height: host.innerHeight, pixelRatio: host.devicePixelRatio })
  const [view, setView] = React.useState<ImagePreviewTransform>(fitImagePreview(1))
  const current = React.useRef(view)
  const scales = image ? imagePreviewScales(image, viewport, viewport.pixelRatio) : { fit: 1, native: 1, max: 8 }
  const [dragging, setDragging] = React.useState(false)
  const drag = React.useRef<{ id: number; origin: PreviewPoint; view: ImagePreviewTransform; moved: boolean; background: boolean } | null>(null)
  const [awake, setAwake] = React.useState(true)
  const hideTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const wake = React.useCallback(() => {
    setAwake(true)
    clearTimeout(hideTimer.current)
    hideTimer.current = setTimeout(() => setAwake(false), 2200)
  }, [])
  const commit = React.useCallback((next: ImagePreviewTransform) => { current.current = next; setView(next) }, [])
  const close = React.useCallback(() => callbacks.current.onClose(), [])
  useMediaPreviewSpaceClose(close, true, host)

  React.useLayoutEffect(() => {
    const el = surface.current
    if (!el) return
    const measure = () => setViewport({ width: el.clientWidth, height: el.clientHeight, pixelRatio: host.devicePixelRatio })
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    host.addEventListener('resize', measure)
    measure()
    return () => { observer.disconnect(); host.removeEventListener('resize', measure) }
  }, [host])

  const previousFit = React.useRef<number | null>(null)
  React.useLayoutEffect(() => {
    if (!image) return
    const atFit = previousFit.current === null || Math.abs(current.current.scale - previousFit.current) < 0.00001
    commit(atFit ? fitImagePreview(scales.fit) : boundImagePreview({ ...current.current, scale: Math.max(scales.fit, Math.min(scales.max, current.current.scale)) }, image, viewport))
    previousFit.current = scales.fit
  }, [image, viewport, scales.fit, scales.max, commit])

  const zoom = React.useCallback((requested: number, anchor: PreviewPoint = { x: 0, y: 0 }) => {
    if (!image) return
    const scale = Math.max(scales.fit, Math.min(scales.max, requested))
    commit(scale <= scales.fit + 0.000001 ? fitImagePreview(scales.fit) : boundImagePreview(zoomImagePreview(current.current, scale, anchor), image, viewport))
    wake()
  }, [image, viewport, scales.fit, scales.max, commit, wake])
  const point = (clientX: number, clientY: number): PreviewPoint => {
    const rect = surface.current!.getBoundingClientRect()
    return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 }
  }

  React.useEffect(() => {
    const el: HTMLElement | null = root.current
    if (!el) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      if (!drag.current) zoom(current.current.scale * imagePreviewWheelFactor(event.deltaY, event.deltaMode, viewport.height), point(event.clientX, event.clientY))
    }
    // React's wheel listener is passive; use a non-passive listener to block browser/canvas zoom.
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [zoom, viewport.height])

  React.useEffect(() => {
    const previousFocus = displayDocument.activeElement instanceof host.HTMLElement ? displayDocument.activeElement : null
    const previousState = onOpenStateElement?.getAttribute('data-media-preview-open') ?? null
    onOpenStateElement?.setAttribute('data-media-preview-open', 'true')
    root.current?.focus({ preventScroll: true })
    wake()
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation(); close()
      } else if (event.key === 'Tab') {
        // Preserve the node viewer's Tab info toggle when the image has focus.
        if (event.target === root.current && callbacks.current.onToggleInfo && !event.shiftKey) {
          event.preventDefault(); event.stopImmediatePropagation(); callbacks.current.onToggleInfo(); wake(); return
        }
        const buttons = Array.from(root.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])
        const index = buttons.indexOf(displayDocument.activeElement as HTMLButtonElement)
        event.preventDefault(); event.stopImmediatePropagation()
        buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
        wake()
      }
    }
    const cancel = () => { drag.current = null; setDragging(false) }
    host.addEventListener('keydown', key, true)
    host.addEventListener('blur', cancel)
    return () => {
      clearTimeout(hideTimer.current)
      host.removeEventListener('keydown', key, true)
      host.removeEventListener('blur', cancel)
      if (previousState === null) onOpenStateElement?.removeAttribute('data-media-preview-open')
      else onOpenStateElement?.setAttribute('data-media-preview-open', previousState)
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [close, onOpenStateElement, wake, host, displayDocument])

  const canPan = Boolean(image && view.scale > scales.fit + 0.000001)
  const finishDrag = (event: React.PointerEvent<HTMLDivElement>, cancelled = false) => {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    drag.current = null
    setDragging(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
    if (!cancelled && start.background && !start.moved && !canPan) close()
  }
  return createPortal(
    <Root ref={setRoot} className="image-preview-dialog" role="dialog" aria-modal="true" aria-label={ariaLabel}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}
      tabIndex={-1} data-canvas-pointer-lock="true" data-controls-visible={awake}
      onPointerMove={event => { event.stopPropagation(); wake() }}
      onPointerUp={event => event.stopPropagation()} onPointerCancel={event => event.stopPropagation()}
      onPointerDown={event => event.stopPropagation()} onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()} onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}>
      <div ref={surface} className="image-preview-dialog__surface" data-pannable={canPan} data-dragging={dragging}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return
          event.preventDefault()
          root.current?.focus({ preventScroll: true })
          drag.current = { id: event.pointerId, origin: { x: event.clientX, y: event.clientY }, view: current.current, moved: false, background: event.target === event.currentTarget }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          const start = drag.current
          if (!start || start.id !== event.pointerId) return
          if (!(event.buttons & 1)) { finishDrag(event, true); return }
          const dx = event.clientX - start.origin.x, dy = event.clientY - start.origin.y
          start.moved ||= Math.abs(dx) >= 4 || Math.abs(dy) >= 4
          if (start.moved && canPan && image) {
            setDragging(true)
            commit(boundImagePreview({ ...start.view, x: start.view.x + dx, y: start.view.y + dy }, image, viewport))
          }
        }}
        onPointerUp={event => finishDrag(event)} onPointerCancel={event => finishDrag(event, true)}
        onLostPointerCapture={event => finishDrag(event, true)}
        onDoubleClick={event => {
          event.preventDefault(); event.stopPropagation()
          if (image) zoom(current.current.scale > scales.fit + 0.000001 ? scales.fit : scales.native, point(event.clientX, event.clientY))
        }}>
        <OxlycImage src={url} eager alt={title} className="image-preview-dialog__image"
          onLoad={event => setImage({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
          style={image ? { width: image.width, height: image.height, maxWidth: 'none', maxHeight: 'none', transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) scale(${view.scale})` } : undefined} />
      </div>
      <span className="image-preview-dialog__title">{title}</span>
      <button className="image-preview-dialog__close" type="button" aria-label={t('generationCommon.imagePreview.closeMedia')}
        title={t('generationCommon.imagePreview.exitKeys')} onClick={close}><DotMatrixIcon name="close" /></button>
      {overlay}
      <div className="image-preview-dialog__controls">
        <div className="image-preview-dialog__toolbar" role="toolbar" aria-label={t('generationCommon.imagePreview.zoomControls')}>
          <button type="button" disabled={!image || !canPan} aria-label={t('generationCommon.imagePreview.zoomOut')} title={t('generationCommon.imagePreview.zoomOut')}
            onClick={() => zoom(current.current.scale / 1.25)}><DotMatrixIcon name="minus" /></button>
          <output className="image-preview-dialog__percentage" aria-label={t('generationCommon.imagePreview.zoomLevel')}>{image ? `${Math.round(view.scale / scales.native * 1000) / 10}%` : '—'}</output>
          <button type="button" disabled={!image || view.scale >= scales.max} aria-label={t('generationCommon.imagePreview.zoomIn')} title={t('generationCommon.imagePreview.zoomIn')}
            onClick={() => zoom(current.current.scale * 1.25)}><DotMatrixIcon name="plus" /></button>
          <span className="image-preview-dialog__divider" />
          <button type="button" disabled={!image} onClick={() => zoom(scales.fit)} title={t('generationCommon.imagePreview.fitWindow')}>
            <DotMatrixIcon name="fit-view" /><span>{t('generationCommon.imagePreview.fitWindow')}</span></button>
          <button type="button" disabled={!image} onClick={() => zoom(scales.native)} title={t('generationCommon.imagePreview.actualSize')} aria-label={t('generationCommon.imagePreview.actualSize')}>100%</button>
          {onToggleInfo && <button type="button" onClick={onToggleInfo} aria-pressed={infoVisible} aria-label={t('generationCommon.imagePreview.mediaInfoTitle')} title={t('generationCommon.imagePreview.mediaInfoTitle')}><DotMatrixIcon name="info" /></button>}
        </div>
        <span className="image-preview-dialog__hint">{t('generationCommon.imagePreview.gestureHint')}</span>
      </div>
    </Root>, portalHost,
  )
}
