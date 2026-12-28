import React from 'react'
import { moveMusicRange, type MusicRange, type RangeHandle } from './elevenMusicRange'
import type { Tr } from './ElevenArrangementEditor'

type SelectionProps = {
  value: MusicRange
  duration: number
  min: number
  max: number
  tr: Tr
  disabled: boolean
  onPreview: (value: MusicRange | null) => void
  onCommit: (value: MusicRange) => void
}

export function ElevenMusicSelection({ value, duration, min, max, tr, disabled, onPreview, onCommit }: SelectionProps) {
  const rail = React.useRef<HTMLDivElement>(null)
  const drag = React.useRef<{ id: number; edge: RangeHandle; x: number; initial: MusicRange; width: number }>(undefined)
  const left = Math.min(1, Math.max(0, value[0] / duration))
  const right = Math.min(1, Math.max(left, value[1] / duration))
  const distance = (event: React.PointerEvent) => {
    const start = drag.current
    if (!start || start.id !== event.pointerId || disabled) return
    return moveMusicRange(
      start.initial,
      start.edge,
      ((event.clientX - start.x) / start.width) * duration,
      duration,
      min,
      max,
    )
  }
  const cancel = () => {
    if (!drag.current) return
    drag.current = undefined
    onPreview(null)
  }
  const grab = (edge: RangeHandle) => ({
    onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
      const width = rail.current?.getBoundingClientRect().width
      if (disabled || !width || event.button !== 0 || !event.isPrimary || drag.current) return
      event.stopPropagation()
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
      drag.current = { id: event.pointerId, edge, x: event.clientX, initial: value, width }
    },
    onPointerMove(event: React.PointerEvent) {
      const next = distance(event)
      if (next) onPreview(next)
    },
    onPointerUp(event: React.PointerEvent) {
      const next = distance(event)
      const changed = drag.current && event.clientX !== drag.current.x
      cancel()
      if (next && changed) onCommit(next)
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
  })
  const handle = (edge: 'start' | 'end', position: number) => {
    const index = edge === 'start' ? 0 : 1
    const label = edge === 'start' ? tr('拖动设置起点', 'Drag to set start') : tr('拖动设置终点', 'Drag to set end')
    return (
      <div
        key={edge}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        data-handle={edge}
        aria-label={label}
        title={label}
        aria-disabled={disabled}
        aria-valuemin={moveMusicRange(value, edge, -duration, duration, min, max)[index]}
        aria-valuemax={moveMusicRange(value, edge, duration, duration, min, max)[index]}
        aria-valuenow={value[index]}
        aria-valuetext={value[index] + tr(' 秒', ' s')}
        style={{ left: position * 100 + '%' }}
        {...grab(edge)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && drag.current) {
            event.stopPropagation()
            cancel()
            return
          }
          if (disabled) return
          const step = event.shiftKey ? 1 : 0.01
          const delta = (
            {
              ArrowLeft: -step,
              ArrowRight: step,
              ArrowDown: -step,
              ArrowUp: step,
              Home: -duration,
              End: duration,
            } as Record<string, number>
          )[event.key]
          if (delta === undefined) return
          event.preventDefault()
          event.stopPropagation()
          onCommit(moveMusicRange(value, edge, delta, duration, min, max))
        }}
      />
    )
  }
  return (
    <div
      className="em-selection"
      ref={rail}
      data-canvas-pointer-lock="true"
      data-disabled={disabled || undefined}
      data-close={right - left < 0.09 || undefined}
    >
      <div className="em-selection-fill" style={{ left: left * 100 + '%', right: (1 - right) * 100 + '%' }}>
        <div className="em-selection-slide" title={tr('拖动平移选区', 'Drag to move selection')} {...grab('move')} />
      </div>
      {handle('start', left)}
      {handle('end', right)}
    </div>
  )
}
