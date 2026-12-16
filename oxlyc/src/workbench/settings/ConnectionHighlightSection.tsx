import { useState, type CSSProperties } from 'react'
import { IconTypography, IconPlayerPlayFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { ConnectionFlowCanvas } from '../generationCanvas/components/ConnectionFlowCanvas'
import { useFlowPaused } from '../generationCanvas/components/useFlowPaused'
import { AppearanceSpeed } from './AppearanceSpeed'
import { AppearanceLandscape } from './AppearanceLandscape'
import {
  CONNECTION_HIGHLIGHT_COLORS,
  FLOW_STYLES, FLOW_COLORS,
  useFlowColor, setFlowColor, useFlowStyle, setFlowStyle,
  type FlowStyle, type FlowColor,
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

const previewEdges = [38, 119].map((startY, i) => ({
  id: 'preview-' + i, active: false, incident: false,
  curve: { startX: 84, startY, endX: 198, endY: 80, bend: 54 },
}))

function ConnectionPreview({ color, speed, style, tint, paused }: {
  color: ConnectionHighlightColor; speed: number; style: FlowStyle; tint: FlowColor; paused: boolean
}): JSX.Element {
  const enabled = connectionHighlightEnabled(color)
  const ring = enabled && <span className="generation-canvas-v2__connection-highlight" />
  return (
    <div className="appearance-links__preview" aria-hidden="true" data-still={paused}
      style={{
        '--generation-connection-highlight': connectionHighlightColorValue(color),
        '--generation-connection-highlight-duration': `${connectionHighlightDurationSeconds(speed)}s`,
        '--generation-connection-highlight-width': '2px',
      } as CSSProperties}>
      <div className="appearance-links__scene">
        <svg className="absolute inset-0 size-full" viewBox="0 0 300 160" fill="none">
          {previewEdges.map(({ id, curve: c }) => <path key={id}
            d={`M${c.startX} ${c.startY}C${c.startX + c.bend} ${c.startY} ${c.endX - c.bend} ${c.endY} ${c.endX} ${c.endY}`}
            stroke="currentColor" strokeOpacity={0.58} strokeWidth={enabled ? 2 : 1.5} />)}
          <g fill="currentColor">
            <circle cx="84" cy="38" r="3" /><circle cx="84" cy="119" r="3" /><circle cx="198" cy="80" r="3" />
          </g>
        </svg>
        {!paused && <ConnectionFlowCanvas preview edges={previewEdges} highlight={connectionHighlightColorValue(color)}
          style={style} color={tint} speed={speed} />}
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
  const style = useFlowStyle()
  const tint = useFlowColor()
  const paused = useFlowPaused()
  const displayed = preview ?? selected
  const active = style !== 'off'
  const colorName = (id: ConnectionHighlightColor) => t(`settings.general.connectionHighlightColors.${id}`)
  return (
    <section data-connection-highlight-settings className="appearance-links mt-5 border-t border-oxlyc-line pt-4" aria-label={t('settings.general.connectionHighlight')}>
      <h3 className="mb-1.5 text-body-sm font-medium text-oxlyc-ink">{t('settings.general.connectionHighlight')}</h3>
      <p className="mb-3 text-caption leading-relaxed text-oxlyc-ink-60">
        {t(paused ? 'settings.general.flowPaused' : 'settings.general.connectionHighlightHint')}
      </p>
      <div className="appearance-links__layout">
        <ConnectionPreview color={displayed} speed={speed} style={style} tint={tint} paused={paused} />
        <div className="appearance-links__options text-caption text-oxlyc-ink-60">
          <div className="appearance-links__setting">
            <span>{t('settings.general.flowStyle')}</span>
            <div role="group" aria-label={t('settings.general.flowStyle')} className="appearance-links__segments">
              {FLOW_STYLES.map(id => <button key={id} type="button" aria-pressed={style === id}
                data-flow-style={id} onClick={() => setFlowStyle(id)}>
                {t(`settings.general.flowStyles.${id}`)}
              </button>)}
            </div>
          </div>
          <div className="appearance-links__setting">
            <span>{t('settings.general.flowColor')}</span>
            <div role="group" aria-label={t('settings.general.flowColor')} className="appearance-links__segments">
              {FLOW_COLORS.map(id => <button key={id} type="button" aria-pressed={tint === id} disabled={!active}
                data-flow-color={id} onClick={() => setFlowColor(id)}>
                <span className="appearance-links__sample" aria-hidden="true"
                  style={{ color: id === 'white' ? '#fff' : connectionHighlightColorValue(displayed) }} />
                {t(`settings.general.flowColors.${id}`)}
              </button>)}
            </div>
          </div>
          <AppearanceSpeed label={t('settings.general.connectionHighlightSpeed')} min={1} max={10} step={1} value={speed}
            disabled={!active && !connectionHighlightEnabled(selected)} display={`${speed} / 10`} onChange={setConnectionHighlightSpeed} />
          <div>
            <div className="appearance-links__label">
              <span>{t('settings.general.linkPalette')}</span>
              <span className="text-oxlyc-ink">{colorName(displayed)}</span>
            </div>
            <div className="appearance-links__colors" role="group" aria-label={t('settings.general.linkPalette')}>
              {CONNECTION_HIGHLIGHT_COLORS.map(({ id, value }) => (
                <button key={id} type="button" data-highlight-color={id} aria-pressed={selected === id}
                  aria-label={colorName(id)} title={colorName(id)}
                  onPointerEnter={() => setPreview(id)} onPointerLeave={() => setPreview(null)}
                  onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPreview(id) }} onBlur={() => setPreview(null)}
                  onClick={() => setConnectionHighlightColor(id)}>
                  <span className="appearance-links__swatch" aria-hidden="true" style={{ color: value }} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
