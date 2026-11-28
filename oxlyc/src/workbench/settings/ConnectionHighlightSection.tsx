import { IconCheck } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import {
  CONNECTION_HIGHLIGHT_COLORS,
  setConnectionHighlightColor,
  setConnectionHighlightSpeed,
  useConnectionHighlightColor,
  useConnectionHighlightSpeed,
} from '../generationCanvas/components/connectionHighlightPreference'

export function ConnectionHighlightSection(): JSX.Element {
  const { t } = useTranslation()
  const selected = useConnectionHighlightColor()
  const speed = useConnectionHighlightSpeed()
  return (
    <div className="mt-5 border-t border-oxlyc-line pt-4">
      <div className="mb-1.5 text-body-sm text-oxlyc-ink">{t('settings.general.connectionHighlight')}</div>
      <div className="mb-3 text-caption leading-relaxed text-oxlyc-ink-40">
        {t('settings.general.connectionHighlightHint')}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {CONNECTION_HIGHLIGHT_COLORS.map((option) => {
          const active = selected === option.id
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              onClick={() => setConnectionHighlightColor(option.id)}
              className={cn(
                'flex min-h-9 items-center gap-2 rounded-oxlyc-sm border px-2.5 py-2 text-left text-caption transition-colors',
                active
                  ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-ink'
                  : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-60 hover:bg-oxlyc-ink-05',
              )}
            >
              {option.id === 'default' ? (
                <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true">
                  <span className="h-px w-4 bg-oxlyc-ink-30" />
                </span>
              ) : (
                <span
                  className="size-4 shrink-0 rounded-full border border-white/50 shadow-sm"
                  style={{ backgroundColor: option.value }}
                  aria-hidden="true"
                />
              )}
              <span className="min-w-0 flex-1 truncate">
                {t(`settings.general.connectionHighlightColors.${option.id}`)}
              </span>
              {active ? <IconCheck size={13} stroke={1.8} aria-hidden="true" /> : null}
            </button>
          )
        })}
      </div>
      {selected !== 'default' ? (
        <div className="mt-4 flex items-center gap-3">
          <span className="shrink-0 text-caption text-oxlyc-ink-60">{t('settings.general.connectionHighlightSpeedSlow')}</span>
          <input
            type="range"
            min={1}
            max={10}
            step={1}
            value={speed}
            onChange={(event) => setConnectionHighlightSpeed(Number(event.currentTarget.value))}
            aria-label={t('settings.general.connectionHighlightSpeed')}
            className="h-1.5 min-w-0 flex-1 cursor-pointer accent-oxlyc-accent"
          />
          <span className="shrink-0 text-caption text-oxlyc-ink-60">{t('settings.general.connectionHighlightSpeedFast')}</span>
        </div>
      ) : null}
    </div>
  )
}
