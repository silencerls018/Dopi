import React from 'react'
import { useTranslation } from 'react-i18next'
import { audioTrimTime } from './audioTrimTime'
import { isRangeDrag } from '../../../resources/music-workbench/local-player/ui/audio-range.mjs'

type Bound = 0 | 1

/** The exact cut and its wider hit target share the waveform's horizontal coordinates. */
export function AudioTrimTimeline({ duration, start, end, disabled, onChange, onMark, onListen, onScrub, onToggle, children }: {
  duration: number; start: number; end: number; disabled: boolean
  onMark: (time: number, other?: number) => void
  onListen: (time: number) => void; onScrub: (time?: number) => void; onToggle: () => void
  onChange: (range: [number, number]) => void; children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const track = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<{ pointerId: number; bound: Bound; offset: number; x: number } | null>(null)
  const pointer = React.useRef<{
    id: number; x: number; right: boolean; selecting: boolean; ruler: boolean; moved: boolean
  } | null>(null)
  const [active, setActive] = React.useState<Bound | null>(null)
  const valid = Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= duration && end > start
  const values: [number, number] = valid ? [start, end] : [0, duration]
  const percent = (value: number) => duration ? value / duration * 100 : 0
  const timeAt = (x: number) => {
    const rect = track.current!.getBoundingClientRect()
    const seconds = (x - rect.left) / Math.max(1, rect.width) * duration
    return Math.max(0, Math.min(duration, Math.round(seconds * 1000) / 1000))
  }
  const change = (bound: Bound, value: number) => {
    const min = bound === 0 ? 0 : values[0] + .01
    const max = bound === 0 ? values[1] - .01 : duration
    const next = Math.max(min, Math.min(max, Math.round(value * 1000) / 1000))
    if (next !== values[bound]) onChange(bound === 0 ? [next, values[1]] : [values[0], next])
  }
  const move = (event: React.PointerEvent<HTMLButtonElement>) => {
    const owner = drag.current
    if (!owner || owner.pointerId !== event.pointerId || !track.current) return
    if (event.clientX === owner.x) return
    owner.x = event.clientX
    const rect = track.current.getBoundingClientRect()
    if (rect.width) change(owner.bound, (event.clientX - owner.offset - rect.left) / rect.width * duration)
  }
  const release = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    setActive(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  return <div className="audio-trim-timeline" style={{
    '--trim-in': percent(values[0]) + '%',
    '--trim-out': percent(values[1]) + '%',
    '--trim-half': percent(values[1] - values[0]) / 2 + 'cqw',
  } as React.CSSProperties}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
    onAuxClick={event => {
      if (event.button !== 1 || disabled) return
      event.preventDefault()
      event.stopPropagation()
      onToggle()
    }}
    onPointerDownCapture={event => {
      if (event.button === 1) { event.preventDefault(); event.stopPropagation(); return }
      if (disabled || !event.isPrimary || (event.button !== 0 && event.button !== 2)) return
      const right = event.button === 2
      const selecting = right || event.shiftKey
      const ruler = !!(event.target as Element).closest('.audio-trim-ruler')
      pointer.current = { id: event.pointerId, x: event.clientX, selecting, right, ruler, moved: false }
      if (selecting || ruler) {
        event.preventDefault()
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        setActive(null)
      }
    }}
    onPointerMoveCapture={event => {
      const p = pointer.current
      if (disabled || !p || p.id !== event.pointerId) return
      // A one-pixel edit on a handle is already a cut adjustment, not a click.
      p.moved ||= drag.current ? p.x !== event.clientX : isRangeDrag(p.x, event.clientX)
      if (!p.moved) return
      if (p.selecting) onMark(timeAt(p.x), timeAt(event.clientX))
      else if (!drag.current) onScrub(p.ruler ? timeAt(event.clientX) : undefined)
    }}
    onPointerUpCapture={event => {
      const p = pointer.current
      if (!p || p.id !== event.pointerId) return
      pointer.current = null
      if (disabled) return
      const time = timeAt(event.clientX)
      const moved = p.moved || (drag.current ? p.x !== event.clientX : isRangeDrag(p.x, event.clientX))
      if (p.selecting) {
        if (moved) onMark(timeAt(p.x), time)
        else if (p.right) onMark(time)
      } else if (!moved) onListen(time)
      else if (p.ruler) onScrub(time)
    }}
    onPointerCancelCapture={() => { pointer.current = null }}
    onLostPointerCapture={() => { pointer.current = null }}>
    <div className="audio-trim-track" ref={track}>
      {children}
      {([0, 1] as const).map(bound => <button key={bound} type="button" role="slider" className="audio-trim-handle"
        data-bound={bound} data-active={active === bound || undefined}
        aria-label={t(bound === 0 ? 'assetLibrary.trim.start' : 'assetLibrary.trim.end')}
        aria-valuemin={bound === 0 ? 0 : values[0] + .01} aria-valuemax={bound === 0 ? values[1] - .01 : duration}
        aria-valuenow={values[bound]} aria-valuetext={audioTrimTime(values[bound])} aria-orientation="horizontal"
        disabled={disabled} style={{ left: percent(values[bound]) + '%' }}
        onPointerEnter={() => { if (!drag.current) setActive(bound) }}
        onPointerLeave={() => { if (!drag.current) setActive(null) }}
        onFocus={() => setActive(bound)} onBlur={() => setActive(null)}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.focus({ preventScroll: true })
          const rect = event.currentTarget.getBoundingClientRect()
          drag.current = { bound, pointerId: event.pointerId, offset: event.clientX - rect.left - rect.width / 2, x: event.clientX }
          setActive(bound)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={move} onPointerUp={event => { move(event); release(event) }}
        onPointerCancel={release} onLostPointerCapture={release}
        onKeyDown={event => {
          const step = event.shiftKey ? .1 : .01
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? duration
            : ['ArrowRight', 'ArrowUp'].includes(event.key) ? values[bound] + step
              : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? values[bound] - step : null
          if (next !== null) { event.preventDefault(); setActive(bound); change(bound, next) }
        }}>
        <i aria-hidden="true" />
      </button>)}
      {active !== null && !disabled && <time className="audio-trim-readout" data-bound={active}
        style={{ left: 'clamp(42px, ' + percent(values[active]) + '%, 100% - 42px)' }}>
        {audioTrimTime(values[active])}
      </time>}
    </div>
    <div className="audio-trim-ruler" aria-hidden="true">
      {[0, .25, .5, .75, 1].map(fraction => <span key={fraction}>{audioTrimTime(duration * fraction).replace(/\.?0+$/, '')}</span>)}
    </div>
  </div>
}
