import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { IconClipboard } from '@tabler/icons-react'
import type { GenerationNodeKind } from '../model/generationCanvasTypes'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'
import { cn } from '../../../utils/cn'
import { NodeAddMenu } from './CanvasToolbar'
import { CanvasMenuShortcut } from './NodeCopyMenuItems'
import type { CanvasContextNodeMenu } from './useCanvasContextNodeMenu'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { categoryCreationKinds } from '../model/categoryCreationPolicy'
import { useCanvasPetEnabled } from './pet/petPreference'

export type CanvasConnectionCreateMenu = CanvasContextNodeMenu & {
  sourceNodeId: string
  sourceSide: ConnectionAnchorSide
}

export function CanvasNodeCreationMenus(props: {
  activeCategoryId: string
  contextMenu: CanvasContextNodeMenu | null
  connectionMenu: CanvasConnectionCreateMenu | null
  onAddContextNode: (kind: GenerationNodeKind, menu: CanvasContextNodeMenu) => void
  onPasteNodes?: (menu: CanvasContextNodeMenu) => void
  onUpload: (menu: CanvasContextNodeMenu) => void
  onImportDocument?: (menu: CanvasContextNodeMenu) => void
  connectionKinds: GenerationNodeKind[]
  onAddConnectedNode: (kind: GenerationNodeKind) => void
  onOpenConnectedChatAi: () => void
  onAddConnectedDepthVideo?: () => void
}) {
  const { t } = useTranslation()
  const petEnabled = useCanvasPetEnabled()
  const { activeCategoryId, contextMenu, connectionMenu, connectionKinds: allowedConnectionKinds, onAddContextNode, onUpload, onAddConnectedNode, onOpenConnectedChatAi, onAddConnectedDepthVideo } = props
  const contextKinds = categoryCreationKinds(activeCategoryId)
  return (
    <>
      {contextMenu ? (
        <NodeAddMenu className={cn('generation-canvas-v2__context-node-menu', 'z-[50]')} style={{ left: contextMenu.stageX, top: contextMenu.stageY }} kinds={contextKinds}
          topActions={[
            ...(props.onPasteNodes ? [{
              label: t('generationCommon.nodeTag.paste'),
              icon: <IconClipboard />,
              shortcut: <CanvasMenuShortcut letter="V" />,
              onSelect: () => props.onPasteNodes?.(contextMenu),
            }] : []),
            ...(!contextKinds && props.onImportDocument ? [{
              label: t('generationCommon.scriptDocument.import'),
              icon: <DotMatrixIcon name="tasks" />,
              onSelect: () => props.onImportDocument?.(contextMenu),
            }] : []),
          ]}
          onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}
          onAddNode={(kind) => onAddContextNode(kind, contextMenu)} onUpload={() => onUpload(contextMenu)} />
      ) : null}
      {connectionMenu && (!contextKinds || allowedConnectionKinds.length > 0) ? (
        <NodeAddMenu className={cn('generation-canvas-v2__connection-create-menu', 'z-[50]')}
          style={{ left: connectionMenu.stageX, top: connectionMenu.stageY }} kinds={allowedConnectionKinds}
          bottomAction={!contextKinds && onAddConnectedDepthVideo ? { label: uiText('depthVideo'), icon: <DotMatrixIcon name="split-nine" />, onSelect: onAddConnectedDepthVideo } : undefined}
          topActions={contextKinds ? undefined : [
            { label: petEnabled ? t('generationCommon.scriptDocument.handoffPet') : t('generationCommon.scriptDocument.handoff'),
              icon: <DotMatrixIcon name="bot" />, onSelect: onOpenConnectedChatAi },
          ]}
          onPointerDown={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}
          onAddNode={onAddConnectedNode} />
      ) : null}
    </>
  )
}
