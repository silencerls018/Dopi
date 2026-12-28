import { useState, type KeyboardEvent } from 'react'
import { IconCheck } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import {
  CANVAS_BACKGROUND_COLORS,
  CANVAS_BACKGROUND_COLOR_VALUES,
  CANVAS_BACKGROUND_STYLES,
  isStarfieldActive,
  type CanvasAppearance,
  type CanvasBackgroundColor,
} from './canvasAppearancePreference'

type Props = {
  appearance: CanvasAppearance
  onChange: (next: CanvasAppearance) => void
  performanceMode: boolean
}

function navigate(event: KeyboardEvent<HTMLDivElement>) {
  const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=radio]'))
  const index = items.findIndex(item => item === event.target)
  if (index < 0) return
  const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.split(' ').length
  const step = {
    ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns,
    Home: -index, End: items.length - index - 1,
  }[event.key]
  if (step == null) return
  event.preventDefault()
  event.stopPropagation()
  const next = items[(index + step + items.length) % items.length]
  next.focus()
  next.click()
}

function CheckMark() {
  return <span className="canvas-swatch-check" aria-hidden="true"><IconCheck size={12} stroke={3} /></span>
}

export function CanvasBackgroundPalette({ appearance, onChange, performanceMode }: Props) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<CanvasBackgroundColor>()
  const animated = isStarfieldActive(appearance, performanceMode)
  const colorValue = CANVAS_BACKGROUND_COLOR_VALUES[preview ?? appearance.color]
  const styleTitle = t('generationCommon.canvasAppearance.backgroundStyle')
  const colorTitle = t('generationCommon.canvasAppearance.backgroundColor')
  const apply = (choice: Pick<CanvasAppearance, 'style'> | Pick<CanvasAppearance, 'color'>) => {
    setPreview(undefined)
    onChange({ ...appearance, ...choice, starfield: performanceMode && appearance.starfield })
  }

  return <div className="canvas-background-palette">
    <div className="canvas-palette-heading">
      <h3>{styleTitle}</h3>
      {animated && <span>{t('generationCommon.canvasAppearance.switchToStatic')}</span>}
    </div>
    <div className="canvas-style-list" role="radiogroup" aria-label={styleTitle} onKeyDown={navigate}>
      {CANVAS_BACKGROUND_STYLES.map(style => {
        const selected = !animated && appearance.style === style
        return <button type="button" key={style} data-appearance-style={style}
          role="radio" aria-checked={selected} tabIndex={appearance.style === style ? 0 : -1}
          onClick={() => apply({ style })}>
          <span className="canvas-swatch" style={{ backgroundColor: colorValue }} aria-hidden="true">
            {selected && <CheckMark />}
          </span>
          <span>{t(`generationCommon.canvasAppearance.style.${style}`)}</span>
        </button>
      })}
    </div>
    <div className="canvas-palette-heading"><h3>{colorTitle}</h3></div>
    <div className="canvas-color-list" role="radiogroup" aria-label={colorTitle} onKeyDown={navigate}>
      {CANVAS_BACKGROUND_COLORS.map(color => {
        const selected = !animated && appearance.color === color
        const name = t(`generationCommon.canvasAppearance.color.${color}`)
        return <button type="button" key={color} data-appearance-color={color}
          role="radio" aria-checked={selected} tabIndex={appearance.color === color ? 0 : -1}
          onMouseEnter={() => setPreview(color)} onMouseLeave={() => setPreview(undefined)}
          onClick={() => apply({ color })}>
          <span className="canvas-swatch" style={{ backgroundColor: CANVAS_BACKGROUND_COLOR_VALUES[color] }} aria-hidden="true">
            {selected && <CheckMark />}
          </span>
          <span>{name}</span>
        </button>
      })}
    </div>
  </div>
}
