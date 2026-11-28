import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { DotMatrixIcon } from '../../ui/app-shell/DotMatrixIcon'

export function MusicButton(): JSX.Element {
  useTranslation()
  const [error, setError] = React.useState('')
  return (
    <div className="relative flex items-center">
      <button
        type="button"
        aria-label={uiText('openOrFocusTheMusicWorkspace')}
        title={uiText('musicOpenOrFocusTheStandaloneWindow')}
        className="grid size-8 place-items-center rounded-oxlyc-sm border-0 bg-transparent text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink cursor-pointer"
        onClick={() => {
          setError('')
          const bridge = getDesktopBridge()?.music
          if (!bridge) {
            setError('请重新启动桌面软件以启用音乐工作台。')
            return
          }
          void bridge.open().catch((error) => setError(error instanceof Error ? error.message : '音乐窗口打开失败'))
        }}
      >
        <DotMatrixIcon name="music" size={18} />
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
