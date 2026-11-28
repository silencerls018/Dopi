import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useAudioTrimDialog } from '../../assets/useAudioTrimDialog'
import { canvasNodeToAssetRefs } from '../../assets/assetTypes'
import { readCachedAudioClassifications } from '../../assets/audioClassifications'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { FloatingToolbarShell, ToolbarButton, ToolbarDivider, ToolbarProvenanceButton } from './NodeFloatingToolbar'
import './nodeImageEditToolbar.css'

const refreshedByAssetEvent = () => {}

export default function NodeAudioToolbar({ node, visible, downloading, onDownload, onOpenProvenance }: {
  node: GenerationCanvasNode; visible: boolean; downloading: boolean
  onDownload: (event: React.MouseEvent) => void; onOpenProvenance: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const projectId = useProjectCanvasStore(state => state.projectId)
  const trim = useAudioTrimDialog(projectId, refreshedByAssetEvent)
  const asset = readCachedAudioClassifications(canvasNodeToAssetRefs(node), projectId)
    .find(item => item.kind === 'audio' && item.renderUrl === node.result?.url)
  return <>
    <FloatingToolbarShell visible={visible} ariaLabel={t('assetLibrary.trim.toolbar')} className="node-image-toolbar node-audio-toolbar">
      <ToolbarButton icon={<DotMatrixIcon name="cutout" />} label={t('assetLibrary.trim.title')}
        disabled={!asset} onClick={() => { if (asset) trim.open(asset) }} />
      <ToolbarDivider />
      <ToolbarButton icon={<DotMatrixIcon name="download" />} label={t('generationCommon.resultDownload.download')}
        disabled={downloading} onClick={onDownload} />
      <ToolbarProvenanceButton onOpen={onOpenProvenance} />
    </FloatingToolbarShell>
    {trim.dialog}
  </>
}
