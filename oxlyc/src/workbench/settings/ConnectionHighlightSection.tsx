import { useId, useState, type CSSProperties } from 'react'
import { IconCheck, IconTypography, IconPlayerPlayFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design/forms'
import { CanvasEdgeRaster } from '../generationCanvas/components/CanvasEdgeRaster'
import { ConnectionStyleSample } from '../generationCanvas/components/ConnectionStyleSample'
import { ConnectionThemeFrame } from '../generationCanvas/components/ConnectionThemeFrame'
import { isDecoratedStyle, linkAccent } from '../generationCanvas/components/connectionThemes'
import { useFlowPauseReason } from '../generationCanvas/components/useFlowPaused'
import { AppearanceSpeed } from './AppearanceSpeed'
import { FlowGlyph } from './FlowGlyph'
import { AppearanceLandscape } from './AppearanceLandscape'
import {
  CONNECTION_HIGHLIGHT_COLORS, CONNECTION_STYLES,
  REVEAL_DELAYS, useConnectionRevealDelay, setConnectionRevealDelay,
  FLOW_STYLES, FLOW_COLORS, type FlowStyle,
  useFlowColor, setFlowColor, useFlowStyle, setFlowStyle,
  useConnectionStyle, setConnectionStyle, type ConnectionStyle,
  useFilmInteraction, setFilmInteraction,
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
import './canvasAppearanceSettings.css'

const previewEdges = [38, 119].map((startY, i) => ({
  id: 'preview-' + i, active: false, incident: false,
  curve: { startX: 84, startY, endX: 198, endY: 80, bend: 54 },
}))

function ConnectionPreview({ color, speed, art, paused, flow }: {
  color: ConnectionHighlightColor; speed: number; art: ConnectionStyle; paused: boolean; flow: FlowStyle
}): React.JSX.Element {
  const enabled = connectionHighlightEnabled(color)
  const highlight = linkAccent(art, connectionHighlightColorValue(color))
  const ring = isDecoratedStyle(art) ? <ConnectionThemeFrame art={art} preview still={paused} />
    : enabled && <span className="generation-canvas-v2__connection-highlight" />
  return (
    <div className="appearance-links__preview" aria-hidden="true" data-still={paused}
      style={{
        '--generation-connection-highlight': highlight,
        '--generation-connection-highlight-duration': `${connectionHighlightDurationSeconds(speed)}s`,
        '--generation-connection-highlight-width': '2px',
      } as CSSProperties}>
      <div className="appearance-links__scene">
        <CanvasEdgeRaster preview previewFlow={flow} edges={previewEdges} art={art}
          highlight={highlight} strong={enabled} />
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
          {isDecoratedStyle(art) && ring}
          <AppearanceLandscape night />
          <span className="absolute grid size-7 place-items-center rounded-full border border-white/40 bg-oxlyc-overlay-chip text-white">
            <IconPlayerPlayFilled size={13} />
          </span>
        </div>
      </div>
    </div>
  )
}

export function ConnectionHighlightSection(): React.JSX.Element {
  const { t } = useTranslation()
  const art = useConnectionStyle()
  const interaction = useFilmInteraction()
  const sparkId = useId()
  const pauseReason = useFlowPauseReason()
  const paused = pauseReason !== null
  const pauseHint = pauseReason && t(`settings.general.motionPause.${pauseReason}`)
  const selected = useConnectionHighlightColor()
  const speed = useConnectionHighlightSpeed()
  const [preview, setPreview] = useState<ConnectionHighlightColor | null>(null)
  const [previewArt, setPreviewArt] = useState<ConnectionStyle | null>(null)
  const style = useFlowStyle()
  const [previewFlow, setPreviewFlow] = useState<FlowStyle | null>(null)
  const displayedFlow = previewFlow ?? style
  const tint = useFlowColor()
  const displayed = preview ?? selected
  const sample = previewArt ?? art
  const staticSample = sample === 'plasmaFilm' ? !interaction : displayedFlow === 'off' && isDecoratedStyle(sample)
  const delay = useConnectionRevealDelay()
  const decorated = isDecoratedStyle(art)
  const active = style !== 'off'
  const colorName = (id: ConnectionHighlightColor) => t(`settings.general.connectionHighlightColors.${id}`)
  return (
    <section data-connection-highlight-settings className="appearance-links mt-5 border-t border-oxlyc-line pt-4" aria-label={t('settings.general.connectionHighlight')}>
      <h3 className="mb-2 text-body-sm font-medium text-oxlyc-ink">{t('settings.general.connectionHighlight')}</h3>
      <p className="mb-3 text-caption leading-relaxed text-oxlyc-ink-60">
        {pauseHint && art !== 'plasmaFilm' ? pauseHint : t('settings.general.connectionHighlightHint')}
      </p>
      <div className="appearance-links__styles text-caption" role="group" aria-label={t('settings.general.connectionStyle')}>
        {CONNECTION_STYLES.map(id => (
          <button key={id} type="button" data-connection-style={id} aria-pressed={art === id}
            onPointerEnter={() => setPreviewArt(id)} onPointerLeave={() => setPreviewArt(null)}
            onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPreviewArt(id) }}
            onBlur={() => setPreviewArt(null)} onClick={() => setConnectionStyle(id)}>
            <ConnectionStyleSample art={id} />
            <span>{t(`settings.general.connectionStyles.${id}`)}</span>
            {art === id && <IconCheck size={13} stroke={2.5} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div className="appearance-links__layout">
        <ConnectionPreview color={displayed} speed={speed} art={sample} flow={displayedFlow}
          paused={paused || staticSample} />
        {art === 'plasmaFilm' ? <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor={sparkId} className="cursor-pointer text-body-sm font-medium text-oxlyc-ink">{t('settings.general.filmInteraction')}</label>
            <p id={`${sparkId}-hint`} className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60" aria-live="polite">
              {pauseHint ? <>
                {t(interaction ? 'settings.general.filmInteractionPending' : 'settings.general.filmInteractionOff')}
                <span className="block">{pauseHint}</span>
              </> : t('settings.general.filmInteractionHint')}
            </p>
          </div>
          <DesignSwitch id={sparkId} data-film-interaction checked={interaction} aria-describedby={`${sparkId}-hint`}
            onChange={event => setFilmInteraction(event.currentTarget.checked)} />
        </div> : <div className="appearance-links__options text-caption text-oxlyc-ink-60">
          <div className="appearance-links__setting appearance-links__motion">
            <span>{t('settings.general.flowStyle')}</span>
            <div role="group" aria-label={t('settings.general.flowStyle')} className="appearance-links__segments appearance-links__motions">
              {FLOW_STYLES.map(id => <button key={id} type="button" aria-pressed={style === id}
                onPointerEnter={() => setPreviewFlow(id)} onPointerLeave={() => setPreviewFlow(null)}
                onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setPreviewFlow(id) }}
                onBlur={() => setPreviewFlow(null)}
                data-flow-style={id} onClick={() => setFlowStyle(id)}>
                <FlowGlyph style={id} />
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
                  style={{ color: id === 'white' ? '#fff' : linkAccent(art, connectionHighlightColorValue(displayed)) }} />
                {t(`settings.general.flowColors.${id}`)}
              </button>)}
            </div>
          </div>
          <AppearanceSpeed label={t('settings.general.connectionHighlightSpeed')} min={1} max={10} step={1} value={speed}
            disabled={!active && (decorated || !connectionHighlightEnabled(selected))} display={`${speed} / 10`} onChange={setConnectionHighlightSpeed} />
          {decorated ? <div>
            <div className="appearance-links__setting">
              <span>{t('settings.general.revealDelay')}</span>
              <div role="group" aria-label={t('settings.general.revealDelay')} className="appearance-links__segments">
                {REVEAL_DELAYS.map(ms => <button key={ms} type="button" data-reveal-delay={ms}
                  disabled={!active} aria-pressed={delay === ms} onClick={() => setConnectionRevealDelay(ms)}>
                  {ms === 0 ? t('settings.general.noDelay') : t('settings.general.delaySeconds', { seconds: ms / 1000 })}
                </button>)}
              </div>
            </div>
            <p className="mt-1.5">{t('settings.general.revealDelayHint')}</p>
          </div> : <div>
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
          </div>}
        </div>}
      </div>
    </section>
  )
}
