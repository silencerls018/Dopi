import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { getScene3DProvider, subscribeScene3DProvider, type Scene3DEditorProps } from './provider'

/** Keep legacy projects readable without mounting the removed renderer or rewriting their data. */
export default function Scene3DNode(props: Scene3DEditorProps): React.JSX.Element {
  const { t } = useTranslation()
  const provider = useSyncExternalStore(subscribeScene3DProvider, getScene3DProvider, getScene3DProvider)
  if (provider) {
    const Editor = provider.Editor
    return <Editor {...props} />
  }
  const result = props.node.result
  const preview = result?.thumbnailUrl || (result?.type === 'image' ? result.url : undefined)
  return (
    <div data-scene3d-unavailable="true" className="flex h-full min-h-[120px] flex-col items-center justify-center gap-3 p-4 text-center text-body-sm text-[var(--oxlyc-ink-60)]">
      {preview ? <img src={preview} alt={props.node.title} className="min-h-0 max-h-[200px] w-full object-contain" draggable={false} /> : null}
      <span>{t('generationCommon.card.scene3dUnavailable')}</span>
    </div>
  )
}
