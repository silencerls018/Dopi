import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconBrush } from '@tabler/icons-react'
import { cn } from '../../../../utils/cn'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { NodeBodyHeader, EmptyStateLauncher } from '../render/CardCommon'
import WhiteboardModal from './WhiteboardModal'
import { readWhiteboardState } from './whiteboardState'
import { inferWhiteboardAspectRatio } from './whiteboardState'
import { findNodeResultUrl } from '../../runner/referenceUrl'
import { referenceAssetKindForNode } from '../../agent/referenceEdgeCapability'
import { consumeWhiteboardAutoOpen, hasWhiteboardAutoOpen } from './whiteboardOpenRequest'

/**
 * 画板节点的 body —— 只画「毛笔启动器」，外壳(header/ring/把手/缩放/聚焦闪光)全由 BaseGenerationNode 提供，
 * 和角色卡/场景卡/音频条同一套机制（resolveRenderKind=whiteboard-card → 共享外壳的 card 分发块）。
 * 删了旧 WhiteboardCardNode 那 270 行平行外壳(双描边/无 header/重复把手)，根治「画板和别的节点不一致」。
 *
 * 「点击打开」做成显式按钮：外壳拖拽在 article 上 setPointerCapture(useNodeDragResize)，子元素收不到
 * pointerup，故不能靠「卡片点击+位移守卫」开 modal；按钮 onPointerDown stopPropagation 不触发拖拽，
 * 卡片其余区域照常可拖。
 */
function WhiteboardCardBodyImpl({
  node,
  readOnly = false,
}: {
  node: GenerationCanvasNode
  readOnly?: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  // 读取与消费分开：只在组件真正挂载后消费，React 严格模式的试渲染不会把一次性请求吃掉。
  const [autoOpenRequested] = React.useState(() => hasWhiteboardAutoOpen(node.id))
  const [open, setOpen] = React.useState(autoOpenRequested)
  const selectNode = useGenerationCanvasStore((state) => state.selectNode)
  const linkedImageSource = useGenerationCanvasStore((state) => {
    for (const incoming of state.edges) {
      if (incoming.target !== node.id) continue
      const source = state.nodes.find((candidate) => candidate.id === incoming.source)
      if (source && referenceAssetKindForNode(source) === 'image') return source
    }
    return null
  })
  const initialState = readWhiteboardState(node)
  const linkedImageUrl = linkedImageSource
    ? findNodeResultUrl(new Map(useGenerationCanvasStore.getState().nodes.map((candidate) => [candidate.id, candidate])), linkedImageSource.id)
    : ''

  React.useEffect(() => {
    if (autoOpenRequested) consumeWhiteboardAutoOpen(node.id)
  }, [autoOpenRequested, node.id])

  const handleOpen = React.useCallback(() => {
    if (readOnly) return
    selectNode(node.id)
    setOpen(true)
  }, [node.id, readOnly, selectNode])

  return (
    <div className={cn('flex h-full w-full flex-col bg-oxlyc-paper')}>
      {/* 标题走左上角，统一 NodeBodyHeader（和占位/镜头节点同款）。 */}
      <div className={cn('p-2.5 pointer-events-none')}>
        <NodeBodyHeader title={node.title || t('generationCommon.whiteboard.title')} />
      </div>
      {/* 中间只留启动器（用户拍板）；圆底图标 + 点击行为统一 EmptyStateLauncher(onActivate)。 */}
      <div className={cn('flex-1 min-h-0 flex flex-col items-center justify-center pb-3')}>
        <EmptyStateLauncher
          icon={<IconBrush size={24} stroke={1.55} />}
          hint={t('generationCommon.whiteboard.openHint')}
          activateAriaLabel={t('generationCommon.whiteboard.openAria')}
          onActivate={handleOpen}
        />
      </div>
      {open ? (
        <WhiteboardModal
          nodeId={node.id}
          sourceKind="whiteboard"
          nodeTitle={node.title || t('generationCommon.whiteboard.title')}
          initialState={initialState}
          initialTool={autoOpenRequested ? 'brush' : undefined}
          deriveImageOnComplete={Boolean(linkedImageSource)}
          {...(!initialState && linkedImageUrl
            ? {
                initialImage: {
                  url: linkedImageUrl,
                  aspectRatio: inferWhiteboardAspectRatio(
                    linkedImageSource?.meta?.imageWidth,
                    linkedImageSource?.meta?.imageHeight,
                  ),
                },
              }
            : {})}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  )
}

const WhiteboardCardBody = React.memo(WhiteboardCardBodyImpl)
WhiteboardCardBody.displayName = 'WhiteboardCardBody'
export default WhiteboardCardBody
