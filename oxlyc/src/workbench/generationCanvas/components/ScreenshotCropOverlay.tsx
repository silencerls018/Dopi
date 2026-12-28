import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconX } from '@tabler/icons-react'
import type { ScreenshotPreview, ScreenshotRegion } from '../../../../electron/shared/canvasScreenshot'
import { normalizeSelectionRect, selectionToPixelRect, type SelectionRect } from './screenshotCropGeometry'

type Props = {
  capture: ScreenshotPreview
  onClose: () => void
  onConfirm: (region: ScreenshotRegion | null) => Promise<void>
}

export function ScreenshotCropOverlay({ capture, onConfirm, onClose }: Props): React.JSX.Element | null {
  const { t } = useTranslation()
  const frame = React.useRef<HTMLDivElement>(null)
  const dialog = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<{ pointer: number; start: { x: number; y: number } } | null>(null)
  const saving = React.useRef(false)
  const [ready, setReady] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  const [selection, setSelection] = React.useState<SelectionRect | null>(null)
  const pixels = selection && selectionToPixelRect(selection, capture.width, capture.height)
  const tooSmall = !!selection && (selection.width * (frame.current?.clientWidth ?? 0) < 3 ||
    selection.height * (frame.current?.clientHeight ?? 0) < 3)

  React.useLayoutEffect(() => {
    const previous = document.activeElement
    dialog.current?.focus({ preventScroll: true })
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])

  async function commit() {
    if (saving.current || !ready || tooSmall || drag.current) return
    saving.current = true
    setBusy(true)
    setFailed(false)
    try {
      await onConfirm(pixels)
    } catch {
      setFailed(true)
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  React.useEffect(() => {
    const key = (event: KeyboardEvent) => {
      event.stopImmediatePropagation()
      if (event.key === 'Tab') {
        event.preventDefault()
        const actions = [...(dialog.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? [])]
        const index = actions.findIndex(button => button === document.activeElement)
        const next = index < 0 ? (event.shiftKey ? actions.length - 1 : 0) : index + (event.shiftKey ? -1 : 1)
        actions[(next + actions.length) % actions.length]?.focus()
      }
      if (event.repeat || saving.current) return
      if (event.key === 'Escape') { event.preventDefault(); onClose() }
      if (event.key === 'Enter' && event.target === dialog.current) { event.preventDefault(); void commit() }
    }
    window.addEventListener('keydown', key, true)
    return () => window.removeEventListener('keydown', key, true)
  })

  function point(event: React.PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width, y: (event.clientY - rect.top) / rect.height }
  }
  function update(event: React.PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (active?.pointer === event.pointerId) setSelection(normalizeSelectionRect(active.start, point(event)))
  }
  const viewport = document.querySelector('.workbench-generation__canvas')
  if (!viewport) return null
  return createPortal(
    <div
      ref={dialog}
      tabIndex={-1}
      className="absolute inset-0 z-[9999] flex flex-col items-center gap-3 overflow-hidden bg-black/80 p-4 text-white outline-none"
      role="dialog" aria-modal="true" aria-label={t('generationCommon.screenshot.title')}
      data-screenshot-crop="true" data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
      onPointerDown={event => event.stopPropagation()}
      onPointerUp={event => event.stopPropagation()}
      onClick={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
    >
      <div className="flex w-full max-w-[900px] items-center justify-between gap-3">
        <p className="text-body-sm">{t('generationCommon.screenshot.hint')}</p>
        <button type="button" disabled={busy} className="grid size-8 shrink-0 place-items-center rounded-full hover:bg-white/20"
          aria-label={t('generationCommon.screenshot.cancel')} onClick={onClose}>
          <IconX size={17} aria-hidden />
        </button>
      </div>
      <div className="flex min-h-0 w-full max-w-[900px] flex-1 items-center justify-center" style={{ containerType: 'size' }}>
        <div
          ref={frame} data-screenshot-frame
          className="relative cursor-crosshair touch-none select-none overflow-hidden rounded-oxlyc-sm shadow-oxlyc-lg"
          onPointerDown={event => {
            if (!ready || busy || drag.current || event.button !== 0) return
            event.preventDefault()
            event.currentTarget.setPointerCapture(event.pointerId)
            drag.current = { pointer: event.pointerId, start: point(event) }
            update(event)
          }}
          onPointerMove={update}
          onPointerUp={event => {
            if (drag.current?.pointer !== event.pointerId) return
            update(event)
            drag.current = null
          }}
          onLostPointerCapture={() => { drag.current = null }}
          onPointerCancel={() => { drag.current = null }}
        >
          <img src={capture.url} alt="" draggable={false} onLoad={() => setReady(true)}
            onError={() => { setReady(false); setFailed(true) }}
            className="block h-auto w-auto" style={{ maxWidth: '100cqw', maxHeight: '100cqh' }} />
          {selection && (
            <div
              className="pointer-events-none absolute border border-white"
              style={{
                left: `${selection.x * 100}%`, top: `${selection.y * 100}%`,
                width: `${selection.width * 100}%`, height: `${selection.height * 100}%`,
                boxShadow: '0 0 0 9999px rgb(0 0 0 / 55%)',
              }}
            />
          )}
        </div>
      </div>
      {failed && <p role="alert" className="text-body-sm">{t(ready ? 'generationCommon.screenshot.saveFailed' : 'generationCommon.screenshot.failed')}</p>}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <span className="text-caption">
          {tooSmall ? t('generationCommon.screenshot.invalid') : pixels
            ? t('generationCommon.screenshot.selected', { width: pixels.sw, height: pixels.sh })
            : t('generationCommon.screenshot.whole', { width: capture.width, height: capture.height })}
        </span>
        {selection && <button type="button" className="text-caption underline" disabled={busy}
          onClick={() => setSelection(null)}>{t('generationCommon.screenshot.reset')}</button>}
        <button type="button" data-screenshot-commit="true" disabled={!ready || busy || tooSmall}
          className="h-9 rounded-full bg-white px-4 text-body-sm font-semibold text-black disabled:opacity-50"
          onClick={() => void commit()}>
          {t(busy ? 'generationCommon.screenshot.saving' : selection ? 'generationCommon.screenshot.addSelection' : 'generationCommon.screenshot.addFull')}
        </button>
      </div>
    </div>,
    viewport,
  )
}
