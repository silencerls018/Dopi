import { useState, type CSSProperties } from 'react'
import { IconTypography, IconPlayerPlayFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useCanvasPerformanceStore } from '../../media/canvasPerformanceStore'
import { AppearanceSpeed } from './AppearanceSpeed'
import { AppearanceLandscape } from './AppearanceLandscape'
import {
  CONNECTION_HIGHLIGHT_COLORS,
  connectionHighlightColorValue,
  connectionHighlightDurationSeconds,
  connectionHighlightEnabled,
  setConnectionHighlightColor,
  setConnectionHighlightSpeed,
  useConnectionHighlightColor,
  useConnectionHighlightSpeed,
  type ConnectionHighlightColor,
} from '../generationCanvas/components/connectionHighlightPreference'
import '../generationCanvas/styles/connectionHighlight.css'

function ConnectionPreview({ color, speed }: { color: ConnectionHighlightColor; speed: number }): JSX.Element {
  const performance = useCanvasPerformanceStore(state => state.enabled)
  const enabled = connectionHighlightEnabled(color)
  const ring = enabled && <span className="generation-canvas-v2__connection-highlight" />
  return (
    <div className="appearance-links__preview" aria-hidden="true" data-still={performance}
      style={{
        '--generation-connection-highlight': connectionHighlightColorValue(color),
        '--generation-connection-highlight-duration': `${connectionHighlightDurationSeconds(speed)}s`,
        '--generation-connection-highlight-width': '2px',
      } as CSSProperties}>
      <div className="appearance-links__scene">
        <svg className="absolute inset-0 size-full" viewBox="0 0 300 160" fill="none">
          <path d="M104 38C150 38 122 80 168 80M104 119C150 119 122 80 168 80" stroke="currentColor" strokeWidth={enabled ? 2 : 1} />
          <g fill="currentColor">
            <circle cx="104" cy="38" r="3" /><circle cx="104" cy="119" r="3" /><circle cx="168" cy="80" r="3" />
          </g>
        </svg>
        <div className="appearance-links__node appearance-links__text">
          {ring}
          <IconTypography size={18} stroke={1.8} />
          <span className="flex w-1/2 flex-col gap-1">
            <span className="h-1 rounded-full bg-oxlyc-ink-30" />
            <span className="h-1 w-2/3 rounded-full bg-oxlyc-ink-20" />
          </span>
        </div>
        <div className="appearance-links__node appearance-links__photo">
          {ring}
          <AppearanceLandscape />
        </div>
        <div className="appearance-links__node appearance-links__video">
          <AppearanceLandscape night />
          <span className="absolute grid size-7 place-items-center rounded-full border border-white/40 bg-oxlyc-overlay-chip text-white">
            <IconPlayerPlayFilled size={13} />
          </span>
        </div>
      </div>
    </div>
  )
}

export function ConnectionHighlightSection(): JSX.Element {
  const { t } = useTranslation()
  const selected = useConnectionHighlightColor()
  const speed = useConnectionHighlightSpeed()
  const [preview, setPreview] = useState<ConnectionHighlightColor | null>(null)
  const enabled = connectionHighlightEnabled(selected)
  return (
    <section data-connection-highlight-settings className="appearance-links mt-5 border-t border-oxlyc-line pt-4" aria-label={t('settings.general.connectionHighlight')}>
      <h3 className="mb-1.5 text-body-sm font-medium text-oxlyc-ink">{t('settings.general.connectionHighlight')}</h3>
      <p className="mb-3 text-caption leading-relaxed text-oxlyc-ink-60">{t('settings.general.connectionHighlightHint')}</p>
      <div className="appearance-links__layout">
        <ConnectionPreview color={preview ?? selected} speed={speed} />
        <div className="flex min-w-0 flex-col justify-center gap-3">
          <div className="appearance-links__colors">
            {CONNECTION_HIGHLIGHT_COLORS.map(({ id, value }) => (
              <button key={id} type="button" data-highlight-color={id} aria-pressed={selected === id}
                onPointerEnter={() => setPreview(id)} onPointerLeave={() => setPreview(null)}
                onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPreview(id) }} onBlur={() => setPreview(null)}
                onClick={() => setConnectionHighlightColor(id)}
                className="flex min-w-0 flex-col items-center gap-2 rounded-oxlyc-sm px-1 py-1.5 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink">
                <span className="appearance-links__swatch" aria-hidden="true" style={{ color: value }} />
                {t(`settings.general.connectionHighlightColors.${id}`)}
              </button>
            ))}
          </div>
          <AppearanceSpeed label={t('settings.general.connectionHighlightSpeed')} min={1} max={10} step={1} value={speed}
            disabled={!enabled} display={enabled ? `${speed} / 10` : '—'} onChange={setConnectionHighlightSpeed} />
        </div>
      </div>
    </section>
  )
}
