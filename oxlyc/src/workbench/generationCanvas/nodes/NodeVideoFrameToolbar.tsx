import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconCut, IconDownload, IconPlayerTrackNext, IconPlayerTrackPrev, IconSparkles } from '@tabler/icons-react'
import {
  FloatingToolbarShell,
  TOOLBAR_ICON as I,
  ToolbarButton,
  ToolbarDivider,
  ToolbarProvenanceButton,
} from './NodeFloatingToolbar'
import { extractVideoFrameToNode } from './extractVideoFrameToNode'
import NodeShotCutPanel from './NodeShotCutPanel'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import LibtvVideoPanel from './LibtvVideoPanel'
import { libtvVideoSource } from './libtvVideoResult'
import NodeVideoAudioSplitAction from './NodeVideoAudioSplitAction'

// 视频节点浮条（按「创作优先级」排左→右，与图片工具栏一致）：左·创作：抽首帧 / 抽尾帧 ｜ 右·工具：按镜头拆 · 下载。
// 抽帧 = 从这段视频取首/尾一帧 → 落独立图片节点（extractVideoFrameToNode），能拿去当 Seedance 首尾帧 /
// 任何参考 / 接力源。抽首/尾用两个不同图标（⏮/⏭）一眼可分。容器/按钮走共享 NodeFloatingToolbar（token 合规）。

type Props = {
  node: GenerationCanvasNode
  downloading: boolean
  onDownload: (event: React.MouseEvent) => void
  visible?: boolean
  /** 生成记录（从卡片右上角迁来）。 */
  onOpenProvenance: () => void
}

export default function NodeVideoFrameToolbar({ node, downloading, onDownload, visible = true, onOpenProvenance }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const [busy, setBusy] = React.useState<'first' | 'last' | null>(null)
  const [shotCutOpen, setShotCutOpen] = React.useState(false)
  const [libtvOpen, setLibtvOpen] = React.useState(false)
  const extract = (which: 'first' | 'last') => {
    if (busy) return
    setBusy(which)
    void extractVideoFrameToNode(node, which).finally(() => setBusy(null))
  }
  return (
    <>
    {libtvOpen ? <LibtvVideoPanel node={node} onClose={() => setLibtvOpen(false)} /> : null}
    {shotCutOpen ? <NodeShotCutPanel node={node} onClose={() => setShotCutOpen(false)} /> : null}
    <FloatingToolbarShell visible={visible} ariaLabel={t('generationCommon.videoToolbar.aria')}>
      <ToolbarButton
        icon={<IconPlayerTrackPrev size={I.size} stroke={I.stroke} />}
        label={
          busy === 'first'
            ? t('generationCommon.videoToolbar.extracting')
            : t('generationCommon.videoToolbar.firstFrame')
        }
        title={t('generationCommon.videoToolbar.firstFrameHint')}
        disabled={busy !== null}
        onClick={() => extract('first')}
      />
      <ToolbarButton
        icon={<IconPlayerTrackNext size={I.size} stroke={I.stroke} />}
        label={
          busy === 'last' ? t('generationCommon.videoToolbar.extracting') : t('generationCommon.videoToolbar.lastFrame')
        }
        title={t('generationCommon.videoToolbar.lastFrameHint')}
        disabled={busy !== null}
        onClick={() => extract('last')}
      />
      <ToolbarButton
        icon={<IconCut size={I.size} stroke={I.stroke} />}
        label={t('generationCommon.videoToolbar.shotCuts')}
        title={t('generationCommon.videoToolbar.shotCutsHint')}
        disabled={busy !== null}
        onClick={() => setShotCutOpen(true)}
      />
      <ToolbarDivider />
      <NodeVideoAudioSplitAction node={node} disabled={busy !== null} />
      {libtvVideoSource(node) ? <ToolbarButton icon={<IconSparkles size={I.size} stroke={I.stroke} />} label={t('generationCommon.libtvVideo.title')} onClick={() => setLibtvOpen(true)} /> : null}
      <ToolbarButton
        icon={<IconDownload size={I.size} stroke={I.stroke} />}
        label={t('generationCommon.imageToolbar.download')}
        title={t('generationCommon.imageToolbar.downloadHint')}
        disabled={downloading}
        onClick={onDownload}
      />
      <ToolbarProvenanceButton onOpen={onOpenProvenance} />
      </FloatingToolbarShell>
    </>
  )
}
