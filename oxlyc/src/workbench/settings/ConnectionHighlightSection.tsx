import { useId, useState, type CSSProperties } from 'react'
import { IconBolt, IconCheck, IconMovie, IconPalette, IconTypography, IconPlayerPlayFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design/forms'
import { CanvasEdgeRaster } from '../generationCanvas/components/CanvasEdgeRaster'
import { ConnectionStyleSample } from '../generationCanvas/components/ConnectionStyleSample'
import { ConnectionThemeFrame } from '../generationCanvas/components/ConnectionThemeFrame'
import { isDecoratedStyle, linkAccent } from '../generationCanvas/components/connectionThemes'
import { useFlowPaused } from '../generationCanvas/components/useFlowPaused'
import { AppearanceSpeed } from './AppearanceSpeed'
import { AppearanceLandscape } from './AppearanceLandscape'
import {
  CONNECTION_HIGHLIGHT_COLORS, CONNECTION_STYLES,
  REVEAL_DELAYS, useConnectionRevealDelay, setConnectionRevealDelay,
  FLOW_STYLES, FLOW_COLORS,
  useFlowColor, setFlowColor, useFlowStyle, setFlowStyle,
  useConnectionStyle, setConnectionStyle, type ConnectionStyle,
  setConnectionEdition, useFilmInteraction, setFilmInteraction,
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

// The preview raster uses a 300-unit viewport. Keep the metal contacts
// registered to the same geometry as the arc at every settings width.
const filmCurve = { startX: 24, startY: 57, endX: 276, endY: 42, bend: 94 }
const filmPreview = [{
  id: 'film-preview', active: false, incident: true,
  curve: filmCurve,
}]

function FilmSettings({ paused }: { paused: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const interaction = useFilmInteraction()
  return <>
    <div className="appearance-links__film">
      <CanvasEdgeRaster preview edges={filmPreview} art="plasmaFilm"
        highlight={linkAccent('plasmaFilm', 'currentColor')} strong />
      <span className="appearance-links__terminal" aria-hidden="true"
        style={{ left: `${filmCurve.startX / 3}%`, top: `${filmCurve.startY}%` }} />
      <span className="appearance-links__terminal" aria-hidden="true"
        style={{ left: `${filmCurve.endX / 3}%`, top: `${filmCurve.endY}%` }} />
      <div className="appearance-links__film-name text-caption">
        <IconBolt size={15} stroke={1.7} aria-hidden="true" />
        {t('settings.general.connectionStyles.plasma')}
      </div>
    </div>
    <div className="mt-3 flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="text-body-sm font-medium text-oxlyc-ink">{t('settings.general.filmInteraction')}</label>
        <p id={`${id}-hint`} className="mt-1 text-caption leading-relaxed text-oxlyc-ink-60">
          {t(paused ? 'settings.general.flowPaused' : 'settings.general.filmInteractionHint')}
        </p>
      </div>
      <DesignSwitch id={id} data-film-interaction checked={interaction} disabled={paused} aria-describedby={`${id}-hint`}
        onChange={event => setFilmInteraction(event.currentTarget.checked)} />
    </div>
  </>
}

function ConnectionPreview({ color, speed, art, paused }: {
  color: ConnectionHighlightColor; speed: number; art: ConnectionStyle; paused: boolean
}): JSX.Element {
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
        <CanvasEdgeRaster preview edges={previewEdges} art={art}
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

export function ConnectionHighlightSection(): JSX.Element {
  const { t } = useTranslation()
  const art = useConnectionStyle()
  const paused = useFlowPaused()
  const film = art === 'plasmaFilm'
  return (
    <section data-connection-highlight-settings className="appearance-links mt-5 border-t border-oxlyc-line pt-4" aria-label={t('settings.general.connectionHighlight')}>
      <div className="appearance-links__header">
        <h3 className="text-body-sm font-medium text-oxlyc-ink">{t('settings.general.connectionHighlight')}</h3>
        <div className="appearance-links__segments appearance-links__edition text-caption text-oxlyc-ink-60"
          role="group" aria-label={t('settings.general.connectionEdition.label')}>
          <button type="button" data-connection-edition="cartoon" aria-pressed={!film} onClick={() => setConnectionEdition('cartoon')}>
            <IconPalette size={16} stroke={1.7} aria-hidden="true" />
            {t('settings.general.connectionEdition.cartoon')}
          </button>
          <button type="button" data-connection-edition="film" aria-pressed={film} onClick={() => setConnectionEdition('film')}>
            <IconMovie size={16} stroke={1.7} aria-hidden="true" />
            {t('settings.general.connectionEdition.film')}
          </button>
        </div>
      </div>
      {film ? <FilmSettings paused={paused} /> : <CartoonSettings art={art} paused={paused} />}
    </section>
  )
}

function CartoonSettings({ art, paused }: { art: ConnectionStyle; paused: boolean }) {
  const { t } = useTranslation()
  const selected = useConnectionHighlightColor()
  const speed = useConnectionHighlightSpeed()
  const [preview, setPreview] = useState<ConnectionHighlightColor | null>(null)
  const [previewArt, setPreviewArt] = useState<ConnectionStyle | null>(null)
  const style = useFlowStyle()
  const tint = useFlowColor()
  const displayed = preview ?? selected
  const delay = useConnectionRevealDelay()
  const decorated = isDecoratedStyle(art)
  const active = style !== 'off'
  const colorName = (id: ConnectionHighlightColor) => t(`settings.general.connectionHighlightColors.${id}`)
  return (
    <>
      <p className="mb-3 text-caption leading-relaxed text-oxlyc-ink-60">
        {t(paused ? 'settings.general.flowPaused' : 'settings.general.connectionHighlightHint')}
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
        <ConnectionPreview color={displayed} speed={speed} art={previewArt ?? art}
          paused={paused || (!active && isDecoratedStyle(previewArt ?? art))} />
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
                  disabled={!active || paused} aria-pressed={delay === ms} onClick={() => setConnectionRevealDelay(ms)}>
                  {ms === 0 ? t('settings.general.noDelay') : `${ms / 1000}s`}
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
        </div>
      </div>
    </>
  )
}
