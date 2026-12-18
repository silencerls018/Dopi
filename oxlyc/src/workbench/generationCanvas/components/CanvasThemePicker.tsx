import { useId } from 'react'
import { IconCheck } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../../design/forms'
import { CANVAS_THEMES, canvasTheme, canvasThemeMotion, type CanvasTheme } from './canvasThemePreference'
import { useFlowPaused } from './useFlowPaused'
import '../styles/canvasThemePicker.css'

function ThemeSample({ value }: { value: CanvasTheme }) {
  const id = useId()
  const flow = value === 'flow'
  return <svg className="canvas-theme-sample" viewBox="0 0 84 36" aria-hidden="true">
    {flow ? <>
      <defs><linearGradient id={id}>
        <stop stopColor="var(--flow-aqua)" /><stop offset=".53" stopColor="var(--flow-iris)" />
        <stop offset="1" stopColor="var(--flow-rose)" />
      </linearGradient></defs>
      <g stroke={`url(#${id})`} fill="none" strokeWidth=".85">
        <path d="M1 19C14 -5 35 11 52 6S79 7 83 16" opacity=".7" />
        {Array.from({ length: 6 }, (_, i) => <path key={i} opacity={.3 + i * .09}
          d={`M1 22 C20 ${26 + 3 * i} 26 ${13 + 4 * i} 46 27 S74 ${38 - i * 3} 83 20`} />)}
      </g>
      <ellipse cx="20" cy="17" rx="10" ry="8" transform="rotate(-27 20 17)" stroke="var(--flow-aqua)" fill="none" />
    </> : <>
      <rect x="3" y="3" width="78" height="30" rx="6" fill="var(--oxlyc-paper)" stroke="var(--oxlyc-ink-20)" />
      <rect x="9" y="6" width="22" height="24" rx="4" fill="var(--oxlyc-accent-soft)" />
    </>}
    {[20, 42, 64].map((cx, i) => <circle key={cx} cx={cx} cy="17" r="4.5"
      fill={i ? 'var(--oxlyc-ink-40)' : flow ? 'var(--flow-aqua)' : 'var(--oxlyc-accent)'} />)}
  </svg>
}

export function CanvasThemePicker() {
  const { t } = useTranslation()
  const name = useId()
  const theme = canvasTheme.useValue()
  const motion = canvasThemeMotion.useValue()
  const paused = useFlowPaused()
  return <fieldset className="canvas-theme-picker">
    <legend>{t('generationCommon.canvasAppearance.theme')}</legend>
    <div className="canvas-theme-options">
      {CANVAS_THEMES.map(value => <label key={value}>
        <input type="radio" name={name} value={value} data-canvas-theme-option={value}
          checked={value === theme} onChange={() => canvasTheme.set(value)} />
        <ThemeSample value={value} />
        <span>{t(`generationCommon.canvasAppearance.${value}`)}</span>
        {value === theme && <IconCheck size={14} stroke={2.5} aria-hidden />}
      </label>)}
    </div>
    {theme === 'flow' && <div className="canvas-theme-motion">
      <label htmlFor={name}>{t('generationCommon.canvasAppearance.themeMotion')}</label>
      <DesignSwitch id={name} checked={motion} onChange={event => canvasThemeMotion.set(event.currentTarget.checked)} />
      {paused && motion && <small>{t('generationCommon.canvasAppearance.themeMotionPaused')}</small>}
    </div>}
  </fieldset>
}
