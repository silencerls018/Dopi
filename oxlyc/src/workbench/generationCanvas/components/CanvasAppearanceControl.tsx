import React from 'react'
import { Popover } from '@mantine/core'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { AuthorContactButton } from '../../../ui/support/AuthorContactButton'
import { IconCheck, IconPalette, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'
import { CanvasFoliageControls } from './CanvasFoliageControls'
import { CanvasShortcutHelp } from './CanvasShortcutHelp'
import { CanvasThemePicker } from './CanvasThemePicker'
import { canvasTheme } from './canvasThemePreference'
import { LightSceneControls } from './lightScenes/LightSceneControls'
import { isLightScene } from './lightScenes/preferences'
import {
  CANVAS_BACKGROUND_COLORS,
  CANVAS_BACKGROUND_COLOR_VALUES,
  CANVAS_BACKGROUND_STYLES,
  CLASSIC_STARFIELD_STYLES,
  vesperCloudBrightness,
  type CanvasAppearance,
  type CanvasBackgroundStyle,
} from './canvasAppearancePreference'

function VesperCloudBrightness({ disabled }: { disabled: boolean }) {
  const { t } = useTranslation()
  const id = React.useId()
  const brightness = vesperCloudBrightness.useValue()
  return <div className="canvas-light-brightness mt-3 text-body-sm text-oxlyc-ink">
    <label htmlFor={id}>{t('generationCommon.canvasAppearance.lightBrightness')}</label>
    <input type="range" id={id} data-light-brightness="vesperCloud"
      min={0} max={100} step={1} value={brightness} aria-valuetext={`${brightness}%`} disabled={disabled}
      onChange={event => vesperCloudBrightness.set(event.currentTarget.valueAsNumber)} />
    <output htmlFor={id}>{brightness}%</output>
  </div>
}

function patternPreview(style: CanvasBackgroundStyle): React.CSSProperties {
  if (style === 'solid') return { backgroundImage: 'none' }
  if (style === 'grid') {
    return {
      backgroundImage:
        'linear-gradient(to right, var(--generation-canvas-theme-pattern-color) 1px, transparent 1px), linear-gradient(to bottom, var(--generation-canvas-theme-pattern-color) 1px, transparent 1px)',
      backgroundSize: '16px 16px',
    }
  }
  return {
    backgroundImage:
      'radial-gradient(circle, var(--generation-canvas-theme-pattern-color) 1px, transparent 1.2px)',
    backgroundSize: '16px 16px',
  }
}

export function CanvasAppearanceControl({
  appearance,
  onChange,
  onAdjustBackgroundView,
}: {
  appearance: CanvasAppearance
  onChange: (next: CanvasAppearance) => void
  onAdjustBackgroundView?: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const performanceMode = useCanvasPerformanceStore((state) => state.enabled)
  const theme = canvasTheme.useValue()
  const [open, setOpen] = React.useState(false)
  const triggerRef = React.useRef<HTMLSpanElement>(null)
  const closeSettings = () => {
    setOpen(false)
    triggerRef.current?.querySelector('button')?.focus({ preventScroll: true })
  }
  const endTimeSelected = appearance.starfield && appearance.starfieldStyle === 'endTime'
  const endTimeHintId = React.useId()
  return (
    <Popover opened={open} onChange={(next) => next ? setOpen(true) : closeSettings()} withinPortal zIndex={9500} position="top-end" offset={12} width="max-content" returnFocus={false}
      closeOnEscape={false} middlewares={{ flip: true, shift: true }} keepMounted={false}>
      <Popover.Target>
      <span ref={triggerRef} className="inline-flex">
      <CanvasNavigationTooltipButton
        label={t('generationCommon.canvasAppearance.open')}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-pressed={!appearance.starfield || performanceMode}
        data-canvas-appearance-trigger="true"
        data-active={!appearance.starfield || performanceMode ? 'true' : undefined}
        className="generation-canvas-v2__starfield-toggle"
        onClick={() => setOpen((value) => !value)}
      >
        <IconPalette size={15} stroke={1.8} aria-hidden="true" />
      </CanvasNavigationTooltipButton>
      </span>
      </Popover.Target>
      {open ? (
        <Popover.Dropdown
          // Handle Escape on bubble so the nested contact dialog can consume it first.
          onKeyDown={event => {
            if (event.key === 'Escape' && !event.defaultPrevented) {
              event.stopPropagation()
              closeSettings()
            }
          }}
          style={{ padding: 0, border: 0, background: 'transparent' }}>
        <section
          className={cn(
            'workbench-shell w-[400px] max-w-[calc(100vw-32px)]',
            'max-h-[min(620px,calc(100vh-88px))] overflow-y-auto rounded-oxlyc border border-workbench-border',
            'bg-oxlyc-paper p-3 shadow-oxlyc-lg pointer-events-auto',
          )}
          data-canvas-pointer-lock="true"
          data-canvas-appearance={theme}
          data-canvas-wheel-lock="true"
          onPointerDown={(event) => event.stopPropagation()}
        >
          <header className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-body font-semibold text-oxlyc-ink">{t('generationCommon.canvasAppearance.title')}</h2>
            <button
              type="button"
              className="grid size-8 place-items-center rounded-oxlyc-sm text-oxlyc-ink-50 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink"
              aria-label={t('generationCommon.canvasAppearance.close')}
              onClick={closeSettings}
            >
              <IconX size={17} aria-hidden="true" />
            </button>
          </header>
          <CanvasShortcutHelp />
          <CanvasThemePicker />

          <fieldset className="mb-4 rounded-oxlyc border border-workbench-border bg-oxlyc-bg p-3">
            <legend className="px-1 text-body-sm font-medium text-oxlyc-ink-60">
              {t('generationCommon.canvasAppearance.dynamicBackground')}
            </legend>
            <div className="grid grid-cols-3 gap-2">
              <div style={{ display: 'contents' }} role="radiogroup" aria-label={t('generationCommon.canvasAppearance.dynamicBackground')}>
                {(['off', ...CLASSIC_STARFIELD_STYLES] as const).map((style) => {
                  const selected = style === 'off' ? !appearance.starfield : appearance.starfield && appearance.starfieldStyle === style
                  return <button
                    key={style} type="button" role="radio" aria-checked={selected}
                    disabled={performanceMode}
                    className={cn(
                      'min-h-10 min-w-0 text-balance break-words rounded-oxlyc-sm border px-2 py-2 text-body-sm text-oxlyc-ink disabled:cursor-not-allowed disabled:opacity-50',
                      selected ? 'border-oxlyc-ink bg-oxlyc-ink-05' : 'border-workbench-border hover:border-oxlyc-ink-40',
                    )}
                    onClick={() => onChange(style === 'off'
                      ? { ...appearance, starfield: false }
                      : { ...appearance, starfield: true, starfieldStyle: style })}
                  >
                    {t(style === 'off' ? 'generationCommon.canvasAppearance.dynamicBackgroundOff'
                      : style === 'endTime' ? 'generationCommon.canvasAppearance.endTimeTitle'
                        : style === 'foliage' ? 'generationCommon.canvasAppearance.foliageTitle'
                        : `generationCommon.navigation.starfieldStyle.${style}`)}
                  </button>
                })}
              </div>
              <AuthorContactButton place="canvas" />
            </div>
            {appearance.starfield && appearance.starfieldStyle === 'foliage' && <CanvasFoliageControls disabled={performanceMode} />}
            {appearance.starfield && appearance.starfieldStyle === 'vesperCloud' && <VesperCloudBrightness disabled={performanceMode} />}
            {(performanceMode || endTimeSelected) && <p id={endTimeHintId} className="mt-3 text-caption leading-relaxed text-oxlyc-ink-60">
              {t(performanceMode ? 'generationCommon.canvasAppearance.dynamicBackgroundPerformanceHint' : 'generationCommon.canvasAppearance.endTimeHint')}
            </p>}
            {endTimeSelected && <button
              type="button" disabled={performanceMode || !onAdjustBackgroundView}
              aria-describedby={endTimeHintId}
              className="mt-3 w-full rounded-oxlyc-sm border border-workbench-border bg-oxlyc-paper px-3 py-2 text-body-sm font-medium text-oxlyc-ink hover:bg-oxlyc-ink-05 disabled:cursor-not-allowed disabled:opacity-50"
              onClick={() => { setOpen(false); onAdjustBackgroundView?.() }}
            >{t('generationCommon.canvasAppearance.endTimeAdjust')}</button>}
            <LightSceneControls
              selected={appearance.starfield && isLightScene(appearance.starfieldStyle) ? appearance.starfieldStyle : undefined}
              disabled={performanceMode}
              onSelect={starfieldStyle => onChange({ ...appearance, starfield: true, starfieldStyle })}
            />
          </fieldset>

          <fieldset>
            <legend className="mb-2 text-body-sm font-medium text-oxlyc-ink-60">
              {t('generationCommon.canvasAppearance.backgroundStyle')}
            </legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup">
              {CANVAS_BACKGROUND_STYLES.map((style) => {
                const selected = (!appearance.starfield || performanceMode) && appearance.style === style
                const previewStyle = {
                  ...patternPreview(style),
                  backgroundColor: CANVAS_BACKGROUND_COLOR_VALUES[appearance.color],
                }
                return (
                  <button
                    key={style}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={cn(
                      'relative overflow-hidden rounded-oxlyc border bg-oxlyc-bg text-oxlyc-ink',
                      selected ? 'border-oxlyc-ink' : 'border-workbench-border hover:border-oxlyc-ink-40',
                    )}
                    onClick={() => onChange({ ...appearance, style, starfield: performanceMode ? appearance.starfield : false })}
                  >
                    <span className="block h-14" style={previewStyle} aria-hidden="true" />
                    <span className="block border-t border-workbench-border bg-oxlyc-paper px-2 py-2 text-body-sm">
                      {t(`generationCommon.canvasAppearance.style.${style}`)}
                    </span>
                    {selected ? (
                      <span className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-oxlyc-paper text-oxlyc-ink shadow-oxlyc-sm">
                        <IconCheck size={15} aria-hidden="true" />
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </fieldset>

          <fieldset className="mt-4">
            <legend className="mb-2 text-body-sm font-medium text-oxlyc-ink-60">
              {t('generationCommon.canvasAppearance.backgroundColor')}
            </legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup">
              {CANVAS_BACKGROUND_COLORS.map((color) => {
                const selected = appearance.color === color
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={cn(
                      'relative overflow-hidden rounded-oxlyc border text-oxlyc-ink',
                      selected ? 'border-oxlyc-ink' : 'border-workbench-border hover:border-oxlyc-ink-40',
                    )}
                    onClick={() => onChange({ ...appearance, color, starfield: performanceMode ? appearance.starfield : false })}
                  >
                    <span
                      className="block h-12"
                      style={{ backgroundColor: CANVAS_BACKGROUND_COLOR_VALUES[color] }}
                      aria-hidden="true"
                    />
                    <span className="block border-t border-workbench-border bg-oxlyc-paper px-2 py-2 text-body-sm">
                      {t(`generationCommon.canvasAppearance.color.${color}`)}
                    </span>
                    {selected ? (
                      <span className="absolute right-2 top-2 grid size-6 place-items-center rounded-full bg-oxlyc-paper text-oxlyc-ink shadow-oxlyc-sm">
                        <IconCheck size={15} aria-hidden="true" />
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          </fieldset>
        </section>
        </Popover.Dropdown>
      ) : null}
    </Popover>
  )
}
