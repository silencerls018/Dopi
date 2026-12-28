import React from 'react'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { type ImageGridSize, type ImageTransformOp } from './useNodeImageEditing'
import type { CropGridSize } from './render/ImageCropGridOverlay'
import { useResultDownload } from './useResultDownload'
import { FloatingToolbarShell, ToolbarButton, ToolbarDivider, ToolbarIconButton, ToolbarMenu, ToolbarProvenanceButton } from './NodeFloatingToolbar'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import WhiteboardModal from './whiteboard/WhiteboardModal'
import { inferWhiteboardAspectRatio, readWhiteboardState } from './whiteboard/whiteboardState'
import { OxlycLoadingMark } from '../../../design'
import './nodeImageEditToolbar.css'

// 图片与素材共用：三视图（可选）｜裁剪 · 抠图 · 切图 · 变换 · 画板｜下载 · 生成记录。
// 点阵外观只作用于图片浮条，保留共享容器的缩放、避让和拖动隐藏行为。

type Props = {
  node: GenerationCanvasNode
  /** 当前打开的可调框：null=未开，1=裁剪，2/3=切图。开着或忙时禁用编辑入口。 */
  editGrid: CropGridSize | null
  imageOpBusy: boolean
  onGridSplit: (gridSize: ImageGridSize) => void
  onCrop: () => void
  onTransform: (op: ImageTransformOp) => void
  onRemoveBackground?: () => void
  removeBackgroundBusy?: boolean
  visible?: boolean
  /** 打开生成记录（原先住卡片右上角，常驻压在图上；2026-08-04 迁来这条浮条）。 */
  onOpenProvenance: () => void
  /** Tier1「人物三视图」：基于当前图建一个预填提示词的新节点（不自动生成）。缺省不渲染该按钮。 */
  onMakeup?: () => void
  /** 场景节点专用：基于当前图创建预填“场景三视图”提示词的新节点。 */
  onSceneTurnaround?: () => void
}

export default function NodeImageEditToolbar({ node, editGrid, imageOpBusy, onGridSplit, onCrop, onTransform, onRemoveBackground, removeBackgroundBusy = false, visible = true, onOpenProvenance, onMakeup, onSceneTurnaround }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const { downloading, download } = useResultDownload(node)
  const [whiteboardOpen, setWhiteboardOpen] = React.useState(false)
  const imageUrl = node.result?.type === 'image' ? node.result.url || '' : ''
  const busy = editGrid !== null || imageOpBusy || removeBackgroundBusy
  const chevron = <DotMatrixIcon name="chevron-down" size={12} className="node-image-toolbar__chevron" />
  return (
    <>
      <FloatingToolbarShell visible={visible} ariaLabel={t('generationCommon.imageToolbar.aria')} className="node-image-toolbar">
        {onMakeup ? (
          <ToolbarButton
            icon={<DotMatrixIcon name="generation" />}
            label={t('generationCommon.imageToolbar.makeup')}
            accent
            title={t('generationCommon.imageToolbar.makeupHint')}
            onClick={onMakeup}
          />
        ) : null}
        {onSceneTurnaround ? (
          <ToolbarButton
            icon={<DotMatrixIcon name="generation" />}
            label={t('generationCommon.imageToolbar.sceneTurnaround')}
            accent
            title={t('generationCommon.imageToolbar.sceneTurnaroundHint')}
            onClick={onSceneTurnaround}
          />
        ) : null}
        {onMakeup || onSceneTurnaround ? <ToolbarDivider /> : null}
        <ToolbarButton
          icon={<DotMatrixIcon name="crop" />}
          label={t('generationCommon.imageToolbar.crop')}
          title={t('generationCommon.imageToolbar.cropHint')}
          disabled={busy}
          onClick={onCrop}
        />
        {onRemoveBackground ? (
          <ToolbarButton
            icon={removeBackgroundBusy ? <OxlycLoadingMark size={20} /> : <DotMatrixIcon name="cutout" />}
            label={removeBackgroundBusy ? t('generationCommon.imageToolbar.removingBackground') : t('generationCommon.imageToolbar.removeBackground')}
            title={t('generationCommon.imageToolbar.removeBackgroundHint')}
            disabled={busy}
            ariaBusy={removeBackgroundBusy}
            onClick={onRemoveBackground}
          />
        ) : null}
        <ToolbarMenu
          icon={<DotMatrixIcon name="split-four" />}
          chevron={chevron}
          label={t('generationCommon.imageToolbar.split')}
          disabled={busy}
          items={[
            { icon: <DotMatrixIcon name="split-four" />, label: t('generationCommon.imageToolbar.fourView'), onClick: () => onGridSplit(2) },
            { icon: <DotMatrixIcon name="split-nine" />, label: t('generationCommon.imageToolbar.gridNine'), onClick: () => onGridSplit(3) },
          ]}
        />
        <ToolbarMenu
          icon={<DotMatrixIcon name="transform" />}
          chevron={chevron}
          label={t('generationCommon.imageToolbar.transform')}
          disabled={busy}
          items={([
            { op: 'rotate-left' as const, icon: <DotMatrixIcon name="rotate-left" /> },
            { op: 'rotate-right' as const, icon: <DotMatrixIcon name="rotate-right" /> },
            { op: 'flip-h' as const, icon: <DotMatrixIcon name="flip-horizontal" /> },
            { op: 'flip-v' as const, icon: <DotMatrixIcon name="flip-vertical" /> },
          ]).map(({ op, icon }) => ({
            icon,
            label: t(`generationCommon.imageToolbar.${op === 'rotate-left' ? 'rotateLeft' : op === 'rotate-right' ? 'rotateRight' : op === 'flip-h' ? 'flipHorizontal' : 'flipVertical'}` as 'generationCommon.imageToolbar.rotateLeft'),
            onClick: () => onTransform(op),
          }))}
        />
        <ToolbarButton
          icon={<DotMatrixIcon name="creation" />}
          label={t('generationCommon.imageToolbar.whiteboard')}
          title={t('generationCommon.imageToolbar.whiteboardHint')}
          disabled={busy || !imageUrl}
          onClick={() => setWhiteboardOpen(true)}
        />
        <ToolbarDivider />
        <ToolbarIconButton
          icon={downloading ? <OxlycLoadingMark size={20} /> : <DotMatrixIcon name="download" />}
          ariaLabel={t('generationCommon.imageToolbar.download')}
          title={t('generationCommon.imageToolbar.downloadHint')}
          disabled={downloading}
          onClick={download}
        />
        <ToolbarProvenanceButton onOpen={onOpenProvenance} icon={<DotMatrixIcon name="info" />} />
      </FloatingToolbarShell>
      {whiteboardOpen && imageUrl ? (
        <WhiteboardModal
          nodeId={node.id}
          sourceKind="image"
          nodeTitle={`${node.title || t('generationCommon.imageToolbar.image')} · ${t('generationCommon.imageToolbar.whiteboard')}`}
          initialState={readWhiteboardState(node)}
          initialImage={{ url: imageUrl, aspectRatio: inferWhiteboardAspectRatio(node.meta?.imageWidth, node.meta?.imageHeight) }}
          onClose={() => setWhiteboardOpen(false)}
        />
      ) : null}
    </>
  )
}
