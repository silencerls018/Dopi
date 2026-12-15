import React from 'react'
import { IconCheck } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { type CanvasCursorPreset, setCanvasCursorPreference } from '../generationCanvas/components/canvasCursorPreference'

export function CanvasCursorCard({ option, active }: {
  option: CanvasCursorPreset
  active: boolean
}): JSX.Element {
  const { t } = useTranslation()
  const name = t(`settings.general.canvasCursorPresets.${option.id}`)
  return (
    <button
      type="button"
      data-cursor-id={option.id}
      aria-pressed={active}
      aria-label={name}
      onClick={() => setCanvasCursorPreference(option.id)}
      style={{ cursor: option.css }}
      className={cn(
        'relative flex w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-oxlyc-sm border px-1 py-3 text-center transition-colors',
        active
          ? 'border-oxlyc-accent bg-oxlyc-accent/10 text-oxlyc-accent'
          : 'border-oxlyc-line bg-oxlyc-ink-05/40 text-oxlyc-ink-80 hover:border-oxlyc-accent/60 hover:bg-oxlyc-ink-05',
      )}
    >
      <img src={option.preview} className="pointer-events-none size-10 object-contain" draggable={false} alt="" />
      <span className={cn('w-full truncate text-caption', active && 'font-semibold')}>{name}</span>
      {active && (
        <span className="absolute left-1.5 top-1.5 grid size-4 place-items-center rounded-full bg-oxlyc-accent text-oxlyc-paper">
          <IconCheck size={11} stroke={3} aria-hidden="true" />
        </span>
      )}
    </button>
  )
}
