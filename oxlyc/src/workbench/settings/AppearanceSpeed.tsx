import type { CSSProperties } from 'react'
import './canvasAppearanceSettings.css'

export function AppearanceSpeed({ label, min, max, step, value, display, disabled, onChange }: {
  label: string
  min: number
  max: number
  step: number
  value: number
  display: string
  disabled?: boolean
  onChange: (value: number) => void
}): React.JSX.Element {
  return (
    <label className="appearance-speed flex min-w-0 items-center gap-3 text-caption text-oxlyc-ink-60">
      <span className="shrink-0">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled}
        aria-label={label} aria-valuetext={display}
        onChange={event => onChange(event.currentTarget.valueAsNumber)}
        style={{ '--progress': `${100 * (value - min) / (max - min)}%` } as CSSProperties} />
      <span className="w-11 shrink-0 text-right tabular-nums text-oxlyc-ink-80">{display}</span>
    </label>
  )
}
