import { useId, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { IconCheck } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../../../design/forms'
import { useFlowPaused } from '../useFlowPaused'
import {
  LIGHT_SCENES,
  lightPoster,
  resetLightSettings,
  setLightSettings,
  useLightSettings,
  type LightScene,
} from './preferences'
import './lightSceneControls.css'

type Props = {
  selected?: LightScene
  disabled: boolean
  onSelect: (mode: LightScene) => void
}

function LightSceneAdjustments({ mode, disabled }: { mode: LightScene; disabled: boolean }) {
  const { t } = useTranslation()
  const { brightness, follow } = useLightSettings(mode)
  const followId = useId()
  const brightnessId = useId()
  const paused = useFlowPaused()

  return <div className="canvas-light-adjustments">
    <div className="canvas-light-brightness">
      <label htmlFor={brightnessId}>{t('generationCommon.canvasAppearance.lightBrightness')}</label>
      <input type="range" id={brightnessId} data-light-brightness={mode}
        min={0} max={100} step={1} value={brightness} aria-valuetext={`${brightness}%`} disabled={disabled}
        onChange={event => setLightSettings(mode, { brightness: event.currentTarget.valueAsNumber })} />
      <output htmlFor={brightnessId}>{brightness}%</output>
    </div>
    <div className="canvas-light-follow">
      <label htmlFor={followId}>{t('generationCommon.canvasAppearance.lightFollow')}</label>
      <DesignSwitch id={followId} size="sm" checked={follow} disabled={disabled || paused} data-light-follow={mode}
        onChange={event => setLightSettings(mode, { follow: event.currentTarget.checked })} />
      <button type="button" disabled={disabled} data-light-reset={mode} onClick={() => resetLightSettings(mode)}>
        {t('generationCommon.canvasAppearance.lightReset')}
      </button>
    </div>
    {!disabled && <p className="text-caption text-oxlyc-ink-60">
      {t(brightness === 0 ? 'generationCommon.canvasAppearance.lightSceneHidden'
        : paused ? 'generationCommon.canvasAppearance.lightSceneStill'
        : follow ? `generationCommon.canvasAppearance.lightSceneHint.${mode}`
        : 'generationCommon.canvasAppearance.lightSceneIndependent')}
    </p>}
  </div>
}

export function LightSceneControls({ selected, disabled, onSelect }: Props) {
  const { t } = useTranslation()
  const labelId = useId()
  const group = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    // Keep both the selection and its controls in view on first selection and reopen.
    if (selected) group.current?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = LIGHT_SCENES.length - 1
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2, Home: -index, End: last - index }[event.key]
    if (step === undefined) return
    event.preventDefault()
    event.stopPropagation()
    const next = (index + step + LIGHT_SCENES.length) % LIGHT_SCENES.length
    group.current?.querySelectorAll<HTMLButtonElement>('[data-light-option]')[next]?.focus()
    onSelect(LIGHT_SCENES[next])
  }

  return <div className="canvas-light-scenes text-body-sm text-oxlyc-ink" ref={group}>
    <div id={labelId} className="mb-2 font-medium text-oxlyc-ink-60">
      {t('generationCommon.canvasAppearance.lightScenes')}
    </div>
    <div role="radiogroup" className="canvas-light-grid" aria-labelledby={labelId}>
      {LIGHT_SCENES.map((mode, index) => {
        const active = mode === selected
        const name = t(`generationCommon.navigation.starfieldStyle.${mode}`)
        return <button type="button" key={mode} data-light-option={mode}
          role="radio" aria-label={name} aria-checked={active} disabled={disabled}
          tabIndex={active || (!selected && index === 0) ? 0 : -1}
          onClick={() => onSelect(mode)}
          onKeyDown={event => navigate(event, index)}>
          <span className="canvas-light-thumbnail">
            <img src={lightPoster(mode)} alt="" draggable={false} decoding="async" />
            {active && <IconCheck size={16} stroke={3} aria-hidden />}
          </span>
          {name}
        </button>
      })}
    </div>
    {selected && <LightSceneAdjustments mode={selected} disabled={disabled} />}
  </div>
}
