import React from 'react'
import { Popover } from '@mantine/core'
import { DesignSwitch } from '../../../design/forms'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { AuthorContactButton } from '../../../ui/support/AuthorContactButton'
import {
  IconBuildingSkyscraper, IconCheck, IconFeather, IconInfinity, IconMoonStars, IconPalette,
  IconPlant2, IconSparkles, IconStar, IconSun, IconWaveSine, IconWorld, IconX,
} from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { CanvasBackgroundPalette } from './CanvasBackgroundPalette'
import '../styles/canvasAppearance.css'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'
import { CanvasFoliageControls } from './CanvasFoliageControls'
import { CanvasShortcutHelp } from './CanvasShortcutHelp'
import { CanvasThemePicker } from './CanvasThemePicker'
import { useFlowPaused } from './useFlowPaused'
import { canvasTheme } from './canvasThemePreference'
import { LightSceneControls } from './lightScenes/LightSceneControls'
import { isLightScene } from './lightScenes/preferences'
import {
  CLASSIC_STARFIELD_STYLES,
  isStarfieldActive,
  vesperCloudBrightness,
  vesperFlight,
  type CanvasAppearance,
} from './canvasAppearancePreference'

function VesperCloudControls({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation()
  const id = React.useId()
  const flightId = React.useId()
  const hintId = React.useId()
  const paused = useFlowPaused()
  const flight = vesperFlight.useValue()
  const brightness = vesperCloudBrightness.useValue()
  return <div className="canvas-light-adjustments text-body-sm text-oxlyc-ink">
    <div className="canvas-light-brightness">
      <label htmlFor={id}>{t('generationCommon.canvasAppearance.lightBrightness')}</label>
      <input type="range" id={id} data-light-brightness="vesperCloud"
        min={0} max={100} step={1} value={brightness} aria-valuetext={`${brightness}%`} disabled={disabled}
        onChange={event => vesperCloudBrightness.set(event.currentTarget.valueAsNumber)} />
      <output htmlFor={id}>{brightness}%</output>
    </div>
    <div className="canvas-light-follow">
      <label htmlFor={flightId}>{t('generationCommon.canvasAppearance.vesperFlight')}</label>
      <DesignSwitch id={flightId} size="sm" data-testid="vesper-flight" aria-describedby={hintId}
        checked={flight} disabled={disabled || paused}
        styles={{ input: { inset: 0, width: '100%', height: '100%', zIndex: 1 } }}
        onChange={event => vesperFlight.set(event.currentTarget.checked)} />
    </div>
    <p id={hintId} className="text-caption text-oxlyc-ink-60">
      {t(paused && !disabled ? 'generationCommon.canvasAppearance.lightSceneStill'
        : brightness === 0 ? 'generationCommon.canvasAppearance.lightSceneHidden'
          : 'generationCommon.canvasAppearance.vesperFlightHint')}
    </p>
  </div>
}

type Props = {
  appearance: CanvasAppearance
  onChange: (next: CanvasAppearance) => void
  onAdjustBackgroundView?: () => void
}

const sceneIcons = {
  stars: IconStar, space: IconMoonStars, nebula: IconSparkles, wind: IconWaveSine,
  endTime: IconInfinity, foliage: IconPlant2, neonHarbor: IconBuildingSkyscraper,
  daybreak: IconSun, vesper: IconFeather, vesperCloud: IconWorld,
}

function CanvasMotionOptions({ appearance, onChange, onAdjustBackgroundView, performanceMode }: Props & { performanceMode: boolean }) {
  const { t } = useTranslation()
  const endTimeSelected = appearance.starfield && appearance.starfieldStyle === 'endTime'
  const endTimeHintId = React.useId()
  return <fieldset className="canvas-motion-options">
    <div className="canvas-motion-grid" role="radiogroup" aria-label={t('generationCommon.canvasAppearance.dynamicBackground')}>
      <div className="canvas-motion-title">
        <h3>{t('generationCommon.canvasAppearance.dynamicBackground')}</h3>
        <button type="button" role="radio" aria-checked={!appearance.starfield} disabled={performanceMode}
          onClick={() => onChange({ ...appearance, starfield: false })}>
          {!appearance.starfield && <IconCheck size={13} aria-hidden="true" />}
          {t('generationCommon.canvasAppearance.dynamicBackgroundOff')}
        </button>
      </div>
      {CLASSIC_STARFIELD_STYLES.map(style => {
        const selected = appearance.starfield && appearance.starfieldStyle === style
        const Icon = sceneIcons[style]
        return <button
          key={style} type="button" role="radio" aria-checked={selected}
          disabled={performanceMode}
          className="canvas-motion-choice"
          onClick={() => onChange({ ...appearance, starfield: true, starfieldStyle: style })}
        >
          <Icon size={18} stroke={1.65} aria-hidden="true" />
          <span>{t(style === 'endTime' ? 'generationCommon.canvasAppearance.endTimeTitle'
            : style === 'foliage' ? 'generationCommon.canvasAppearance.foliageTitle'
              : `generationCommon.navigation.starfieldStyle.${style}`)}</span>
          {selected && <IconCheck size={15} stroke={2.5} aria-hidden="true" />}
        </button>
      })}
    </div>
    {appearance.starfield && appearance.starfieldStyle === 'foliage' && <CanvasFoliageControls disabled={performanceMode} />}
    {appearance.starfield && appearance.starfieldStyle === 'vesperCloud' && <VesperCloudControls disabled={performanceMode} />}
    {(performanceMode || endTimeSelected) && <p id={endTimeHintId} className="mt-3 text-caption leading-relaxed text-oxlyc-ink-60">
      {t(performanceMode ? 'generationCommon.canvasAppearance.dynamicBackgroundPerformanceHint' : 'generationCommon.canvasAppearance.endTimeHint')}
    </p>}
    {endTimeSelected && <button
      type="button" disabled={performanceMode || !onAdjustBackgroundView}
      aria-describedby={endTimeHintId}
      className="mt-3 w-full rounded-oxlyc-sm border border-workbench-border bg-oxlyc-paper px-3 py-2 text-body-sm font-medium text-oxlyc-ink hover:bg-oxlyc-ink-05 disabled:cursor-not-allowed disabled:opacity-50"
      onClick={onAdjustBackgroundView}
    >{t('generationCommon.canvasAppearance.endTimeAdjust')}</button>}
    <AuthorContactButton place="canvas" />
  </fieldset>
}

const tabs = [
  ['palette', 'palette'], ['motion', 'motionTab'], ['light', 'lightTab'], ['theme', 'themeTab'],
] as const
type AppearanceTab = typeof tabs[number][0]

export function CanvasAppearanceControl({ appearance, onChange, onAdjustBackgroundView }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const performanceMode = useCanvasPerformanceStore(state => state.enabled)
  const theme = canvasTheme.useValue()
  const [open, setOpen] = React.useState(false)
  const [tab, setTab] = React.useState<AppearanceTab>('palette')
  const triggerRef = React.useRef<HTMLSpanElement>(null)
  const id = React.useId()
  const title = t('generationCommon.canvasAppearance.title')
  const animated = isStarfieldActive(appearance, performanceMode)
  const light = appearance.starfield && isLightScene(appearance.starfieldStyle) ? appearance.starfieldStyle : undefined
  const currentEffect = animated ? (light ? 'light' : 'motion') : undefined

  const toggle = (next: boolean) => {
    if (next) setTab('palette')
    else triggerRef.current?.querySelector('button')?.focus({ preventScroll: true })
    setOpen(next)
  }

  function navigate(event: React.KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex(([key]) => key === tab)
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -index, End: tabs.length - 1 - index }[event.key]
    if (step == null) return
    event.preventDefault()
    event.stopPropagation()
    const next = (index + step + tabs.length) % tabs.length
    setTab(tabs[next][0])
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[next]?.focus()
  }

  return (
    <Popover opened={open} onChange={toggle} withinPortal trapFocus zIndex={9500} position="top-end" offset={12} width="max-content"
      closeOnEscape={false} middlewares={{ flip: true, shift: { padding: 8, crossAxis: true } }} returnFocus={false}>
      <Popover.Target>
        <span ref={triggerRef} className="inline-flex">
          <CanvasNavigationTooltipButton
            label={t('generationCommon.canvasAppearance.open')}
            aria-expanded={open}
            aria-haspopup="dialog"
            aria-pressed={!animated}
            data-canvas-appearance-trigger="true"
            data-active={!animated ? 'true' : undefined}
            className="generation-canvas-v2__starfield-toggle"
            onClick={() => toggle(!open)}
          >
            <IconPalette size={15} stroke={1.8} aria-hidden="true" />
          </CanvasNavigationTooltipButton>
        </span>
      </Popover.Target>
      {open && <Popover.Dropdown
        aria-label={title}
        // Let the nested contact dialog consume Escape first.
        onKeyDown={event => {
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.stopPropagation()
          const help = event.currentTarget.querySelector<HTMLDetailsElement>('[data-canvas-shortcuts][open]')
          if (help) {
            help.open = false
            help.querySelector('summary')?.focus()
          } else toggle(false)
        }}
        style={{ padding: 0, border: 0, background: 'transparent' }}>
        <section
          className="workbench-shell canvas-appearance"
          data-canvas-pointer-lock="true"
          data-canvas-appearance={theme}
          data-canvas-keyboard-lock="true"
          data-canvas-wheel-lock="true"
          onBlur={event => {
            const help = event.currentTarget.querySelector<HTMLDetailsElement>('[data-canvas-shortcuts][open]')
            if (help && !help.contains(event.relatedTarget)) help.open = false
          }}
          onPointerDown={event => {
            event.stopPropagation()
            const help = event.currentTarget.querySelector<HTMLDetailsElement>('[data-canvas-shortcuts][open]')
            if (help && !help.contains(event.target as Node)) help.open = false
          }}
        >
          <header>
            <h2>{title}</h2>
            <CanvasShortcutHelp />
            <button type="button" className="canvas-appearance-close"
              aria-label={t('generationCommon.canvasAppearance.close')} onClick={() => toggle(false)}>
              <IconX size={17} aria-hidden="true" />
            </button>
          </header>
          <div className="canvas-appearance-tabs" role="tablist" aria-label={title} onKeyDown={navigate}>
            {tabs.map(([key, label]) => <button type="button" key={key} role="tab" id={`${id}-${key}`}
              data-autofocus={key === 'palette' || undefined} data-appearance-tab={key} data-playing={currentEffect === key || undefined}
              aria-controls={`${id}-panel`} aria-selected={tab === key} tabIndex={tab === key ? 0 : -1}
              onClick={() => setTab(key)}>
              {t(`generationCommon.canvasAppearance.${label}`)}
            </button>)}
          </div>
          <div key={tab} role="tabpanel" className="canvas-appearance-page" data-appearance-page={tab}
            id={`${id}-panel`} aria-labelledby={`${id}-${tab}`}>
            {tab === 'palette' && <CanvasBackgroundPalette appearance={appearance} onChange={onChange} performanceMode={performanceMode} />}
            {tab === 'motion' && <CanvasMotionOptions appearance={appearance} onChange={onChange} performanceMode={performanceMode}
              onAdjustBackgroundView={onAdjustBackgroundView && (() => { setOpen(false); onAdjustBackgroundView() })} />}
            {tab === 'light' && <>
              {performanceMode && <p className="mb-2 text-caption text-oxlyc-ink-60">
                {t('generationCommon.canvasAppearance.dynamicBackgroundPerformanceHint')}
              </p>}
              <LightSceneControls selected={light} disabled={performanceMode}
                onSelect={starfieldStyle => onChange({ ...appearance, starfield: true, starfieldStyle })} />
            </>}
            {tab === 'theme' && <CanvasThemePicker />}
          </div>
        </section>
      </Popover.Dropdown>}
    </Popover>
  )
}
