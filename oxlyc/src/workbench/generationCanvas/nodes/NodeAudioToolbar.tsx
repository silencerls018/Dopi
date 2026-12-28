import { useTranslation } from 'react-i18next'
import AudioCleanupActions from './AudioCleanupActions'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useAudioTrimDialog } from '../../assets/useAudioTrimDialog'
import { canvasNodeToAssetRefs } from '../../assets/assetTypes'
import { readCachedAudioClassifications } from '../../assets/audioClassifications'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { FloatingToolbarShell, ToolbarIconButton, ToolbarDivider, ToolbarProvenanceButton } from './NodeFloatingToolbar'
import './nodeImageEditToolbar.css'

const refreshedByAssetEvent = () => {}

export default function NodeAudioToolbar({ node, visible, downloading, onDownload, onOpenProvenance }: {
  node: GenerationCanvasNode; visible: boolean; downloading: boolean
  onDownload: (event: React.MouseEvent) => void; onOpenProvenance: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const projectId = useProjectCanvasStore(state => state.projectId)
  const trim = useAudioTrimDialog(projectId, refreshedByAssetEvent)
  const asset = readCachedAudioClassifications(canvasNodeToAssetRefs(node), projectId)
    .find(item => item.kind === 'audio' && item.renderUrl === node.result?.url)
  return <>
    <FloatingToolbarShell visible={visible} ariaLabel={t('assetLibrary.trim.toolbar')} className="node-image-toolbar node-audio-toolbar"
      keepAboveNode={node.status === 'error' || node.status === 'recoverable' || node.result?.downloadStatus === 'failed'}>
      <AudioCleanupActions node={node} />
      <ToolbarDivider />
      <ToolbarIconButton icon={<DotMatrixIcon name="cutout" size={16} />} title={t('assetLibrary.trim.title')} ariaLabel={t('assetLibrary.trim.title')}
        disabled={!asset} onClick={() => { if (asset) trim.open(asset) }} />
      <ToolbarIconButton icon={<DotMatrixIcon name="download" size={16} />} title={t('generationCommon.resultDownload.download')}
        ariaLabel={t('generationCommon.resultDownload.download')}
        disabled={downloading} onClick={onDownload} />
      <ToolbarProvenanceButton onOpen={onOpenProvenance} />
    </FloatingToolbarShell>
    {trim.dialog}
  </>
}
