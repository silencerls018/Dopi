import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'

export function MusicButton(): React.JSX.Element {
  const { t } = useTranslation()
  const [error, setError] = React.useState('')
  return (
    <div className="relative flex items-center">
      <button
        type="button"
        aria-label={uiText('openOrFocusTheMusicWorkspace')}
        title={uiText('musicOpenOrFocusTheStandaloneWindow')}
        className="workbench-music-button inline-flex h-8 min-w-8 items-center justify-center gap-1.5 rounded-oxlyc-sm border-0 bg-transparent text-caption font-medium text-oxlyc-ink-80 cursor-pointer"
        onClick={() => {
          setError('')
          const bridge = getDesktopBridge()?.music
          if (!bridge) {
            setError(uiText('musicRestartToOpen'))
            return
          }
          void bridge.open().catch((error) => setError(error instanceof Error ? error.message : uiText('musicOpenFailed')))
        }}
      >
        <DotMatrixIcon name="music" size={18} />
        <span className="hidden min-[1180px]:inline">{t('settings.tab.music')}</span>
      </button>
      {error ? (
        <button
          type="button"
          role="alert"
          onClick={() => setError('')}
          className="absolute right-0 top-9 z-[100] w-64 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-3 text-caption text-oxlyc-ink shadow-oxlyc-lg"
        >
          {error}
        </button>
      ) : null}
    </div>
  )
}
