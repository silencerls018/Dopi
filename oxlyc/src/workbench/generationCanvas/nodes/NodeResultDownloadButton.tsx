import { useToolbarPresence } from './useToolbarPresence'
import { useTranslation } from 'react-i18next'
import { IconDownload } from '@tabler/icons-react'
import { useResultDownload } from './useResultDownload'
import { FloatingToolbarShell, TOOLBAR_ICON as I, ToolbarButton, ToolbarProvenanceButton } from './NodeFloatingToolbar'
import NodeVideoFrameToolbar from './NodeVideoFrameToolbar'
import NodeAudioToolbar from './NodeAudioToolbar'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

// 非图片结果（视频等）的浮条：视频结果 → 抽首帧/抽尾帧 + 下载（NodeVideoFrameToolbar）；
// 其它非图片结果 → 仅下载。图片结果的下载在 NodeImageEditToolbar。仅在选中且有可下载结果时渲染。

type Props = {
  node: GenerationCanvasNode
  selected: boolean
  /** 生成记录（从卡片右上角迁来；这条链覆盖视频与其它非图片结果）。 */
  onOpenProvenance: () => void
}

export default function NodeResultDownloadButton({ node, selected, onOpenProvenance }: Props): React.JSX.Element | null {
  const { t } = useTranslation()
  const { canDownload, downloading, download } = useResultDownload(node)
  const present = useToolbarPresence(selected)
  if (!present || !canDownload || node.result?.type === 'image') return null

  // 视频结果 → 专用浮条（抽首/尾帧 + 下载）。
  if (node.result?.type === 'video') {
    return <NodeVideoFrameToolbar node={node} visible={selected} downloading={downloading} onDownload={download} onOpenProvenance={onOpenProvenance} />
  }
  if (node.result?.type === 'audio') {
    return <NodeAudioToolbar node={node} visible={selected} downloading={downloading} onDownload={download} onOpenProvenance={onOpenProvenance} />
  }

  return (
    <FloatingToolbarShell visible={selected} ariaLabel={t('generationCommon.resultDownload.actions')}>
      <ToolbarButton
        icon={<IconDownload size={I.size} stroke={I.stroke} />}
        label={t('generationCommon.resultDownload.download')}
        title={t('generationCommon.resultDownload.downloadHint')}
        disabled={downloading}
        onClick={download}
      />
      <ToolbarProvenanceButton onOpen={onOpenProvenance} />
    </FloatingToolbarShell>
  )
}
