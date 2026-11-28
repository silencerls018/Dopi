import React from 'react'
import { useTranslation } from 'react-i18next'
import { audioTrimTime } from './audioTrimTime'

/** The handles share the waveform's exact horizontal bounds, including at 0 and EOF. */
export function AudioTrimTimeline({ duration, start, end, disabled, onChange, children }: {
  duration: number; start: number; end: number; disabled: boolean
  onChange: (range: [number, number]) => void; children: React.ReactNode
}): JSX.Element {
  const { t } = useTranslation()
  const track = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<{ pointerId: number; bound: 0 | 1 } | null>(null)
  const valid = Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end <= duration && end > start
  const values: [number, number] = valid ? [start, end] : [0, duration]
  const percent = (value: number) => duration ? value / duration * 100 : 0
  const change = (bound: 0 | 1, value: number) => {
    const next = Math.max(bound === 0 ? 0 : values[0] + .01, Math.min(bound === 0 ? values[1] - .01 : duration, Math.round(value * 1000) / 1000))
    onChange(bound === 0 ? [next, values[1]] : [values[0], next])
  }
  const move = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId || !track.current) return
    const rect = track.current.getBoundingClientRect()
    change(drag.current.bound, (event.clientX - rect.left) / rect.width * duration)
  }
  return <div className="audio-trim-timeline">
    <div className="audio-trim-ruler" aria-hidden="true">
      {[0, .25, .5, .75, 1].map(fraction => <span key={fraction}>{audioTrimTime(duration * fraction).slice(0, -4)}</span>)}
    </div>
    <div className="audio-trim-track" ref={track}>
      {children}
      <div className="audio-trim-mask" style={{ left: 0, width: `${percent(values[0])}%` }} />
      <div className="audio-trim-mask" style={{ right: 0, width: `${100 - percent(values[1])}%` }} />
      <div className="audio-trim-region" style={{ left: `${percent(values[0])}%`, width: `${percent(values[1] - values[0])}%` }} />
      {([0, 1] as const).map(bound => <button key={bound} type="button" role="slider" className="audio-trim-handle"
        aria-label={t(`assetLibrary.trim.${bound === 0 ? 'start' : 'end'}`)}
        aria-valuemin={bound === 0 ? 0 : values[0] + .01} aria-valuemax={bound === 0 ? values[1] - .01 : duration}
        aria-valuenow={values[bound]} aria-valuetext={audioTrimTime(values[bound])} aria-orientation="horizontal"
        disabled={disabled} style={{ left: `${percent(values[bound])}%` }}
        onPointerDown={event => {
          if (event.button !== 0) return
          event.preventDefault(); event.stopPropagation(); event.currentTarget.focus()
          drag.current = { bound, pointerId: event.pointerId }; event.currentTarget.setPointerCapture(event.pointerId)
        }} onPointerMove={move} onPointerUp={event => {
          move(event); drag.current = null
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }} onPointerCancel={() => { drag.current = null }} onLostPointerCapture={() => { drag.current = null }}
        onKeyDown={event => {
          const step = event.shiftKey ? .1 : .01
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? duration
            : ['ArrowRight', 'ArrowUp'].includes(event.key) ? values[bound] + step
              : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? values[bound] - step : null
          if (next !== null) { event.preventDefault(); event.stopPropagation(); change(bound, next) }
        }}><i aria-hidden="true" /></button>)}
    </div>
  </div>
}
