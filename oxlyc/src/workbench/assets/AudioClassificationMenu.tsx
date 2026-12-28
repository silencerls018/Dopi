import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import type { AssetRef, AssetAudioTag } from './assetTypes'
import { saveAudioClassifications } from './audioClassifications'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { toast } from '../../ui/toast'

export function AudioClassificationMenu({ asset, onClose }: { asset: AssetRef; onClose: () => void }): React.JSX.Element | null {
  useTranslation()
  if (asset.kind !== 'audio') return null
  const classify = async (tag: AssetAudioTag | null) => {
    const projectId = useProjectCanvasStore.getState().projectId
    onClose()
    try { await saveAudioClassifications(projectId, [asset], tag) }
    catch (error) { toast(error instanceof Error ? error.message : uiText('couldNotSaveAudioClassification'), 'error') }
  }
  return <div className="audio-classification-options" role="group" aria-label={uiText('allAudio')}>
    {([['music', 'music'], ['voice', 'vocals'], ['sound', 'soundEffect'], [null, 'unclassified']] as const).map(([tag, label]) =>
    <button key={tag || 'none'} type="button" role="menuitemradio" aria-checked={(asset.audioTag || null) === tag}
      className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-caption text-oxlyc-ink hover:bg-oxlyc-ink-05 aria-checked:bg-oxlyc-ink-10"
      onClick={() => void classify(tag)}>{uiText(label)}</button>)}
  </div>
}
