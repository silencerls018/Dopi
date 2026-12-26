import { useTranslation } from 'react-i18next'
import { lightPoster, useLightSettings, type LightScene } from './preferences'
import { SceneSurface } from './SceneSurface'

export function LightSceneBackground({ mode, animated }: { mode: LightScene; animated: boolean }) {
  const { t } = useTranslation()
  const settings = useLightSettings(mode)
  return <SceneSurface mode={mode} poster={lightPoster(mode)} animated={animated} {...settings} paused={false}
    notice={<span role="status" className="canvas-illustrated__notice">
      {t('generationCommon.canvasAppearance.lightSceneFallback')}
    </span>} />
}
