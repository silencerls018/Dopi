import { IconPin, IconPinFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'

export function NodeComposerPin({ pinned }: { pinned: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  return <button type="button" data-node-composer-pin className="node-composer-pin" aria-pressed={pinned}
    aria-label={t('generationCommon.composer.pinParameters')}
    title={t(pinned ? 'generationCommon.composer.unpinAllParameters' : 'generationCommon.composer.pinAllParameters')}
    onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onClick={event => { event.stopPropagation(); const state = useCanvasComposerPreference.getState(); state.setPinned(!state.pinned) }}>
    {pinned ? <IconPinFilled size={14} aria-hidden /> : <IconPin size={14} aria-hidden />}
  </button>
}
