import { IconArrowsShuffle } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { CanvasNavigationTooltipButton } from './CanvasNavigationTooltipButton'
import { randomizeCanvasStarfield, isStarfieldActive, type CanvasAppearance } from './canvasAppearancePreference'

export function CanvasStarfieldControl({ appearance, onChange }: {
  appearance: CanvasAppearance
  onChange: (next: CanvasAppearance) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const performanceMode = useCanvasPerformanceStore((state) => state.enabled)
  const active = isStarfieldActive(appearance, performanceMode)
  const currentName = active
    ? t(`generationCommon.navigation.starfieldStyle.${appearance.starfieldStyle}`)
    : t('generationCommon.canvasAppearance.dynamicBackgroundOff')

  return <CanvasNavigationTooltipButton
    label={t('generationCommon.navigation.randomBackground')}
    tooltip={performanceMode
      ? t('generationCommon.navigation.starfieldPerformanceHint')
      : t('generationCommon.navigation.randomBackgroundHint', { current: currentName })}
    disabled={performanceMode}
    data-canvas-background-random="true"
    data-active={active ? 'true' : undefined}
    data-starfield-style={active ? appearance.starfieldStyle : undefined}
    className="generation-canvas-v2__starfield-toggle"
    onClick={() => { if (!performanceMode) onChange(randomizeCanvasStarfield(appearance, performanceMode)) }}
  ><IconArrowsShuffle size={15} stroke={1.8} aria-hidden="true" /></CanvasNavigationTooltipButton>
}
