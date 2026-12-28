import React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from '../../../ui/toast'
import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { categoryAllowsCreation } from '../model/categoryCreationPolicy'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { completeNodeConnection } from '../nodes/completeNodeConnection'
import { requestWhiteboardAutoOpen } from '../nodes/whiteboard/whiteboardOpenRequest'
import { canDeriveDepthVideo, createDepthVideoNode } from '../nodes/depthVideoNode'
import { connectCanvasNodeToChat } from './canvasChatConnectionTarget'
import { availableConnectionCreateKinds, connectedMediaInput } from './connectionCreateMenuKinds'
import { useCanvasConnectionCancellation } from './useCanvasConnectionCancellation'
import type { CanvasConnectionCreateMenu } from './CanvasNodeCreationMenus'
import type { CanvasContextNodeMenu } from './useCanvasContextNodeMenu'
import type { CanvasConnectionEmptyDrop } from './useDragToConnect'

type Options = {
  activeCategoryId: string
  stageRef: React.RefObject<HTMLDivElement | null>
  nodes: readonly GenerationCanvasNode[]
  allEdges: readonly GenerationCanvasEdge[]
  contextNodeMenu: CanvasContextNodeMenu | null
  setContextNodeMenu: (menu: CanvasContextNodeMenu | null) => void
  pendingConnectionSourceId: string
  cancelConnection: () => void
}

export function useCanvasNodeCreationMenus({
  activeCategoryId, stageRef, nodes, allEdges, contextNodeMenu, setContextNodeMenu, pendingConnectionSourceId, cancelConnection,
}: Options) {
  const { t } = useTranslation()
  const addNode = useGenerationCanvasStore(state => state.addNode)
  const hasClipboard = useGenerationCanvasStore(state => state.hasClipboard)
  const startConnection = useGenerationCanvasStore(state => state.startConnection)
  const selectNode = useGenerationCanvasStore(state => state.selectNode)
  const [connectionCreateMenu, setConnectionCreateMenu] = React.useState<CanvasConnectionCreateMenu | null>(null)
  useCanvasConnectionCancellation({
    pendingConnectionSourceId,
    connectionMenuOpen: Boolean(connectionCreateMenu),
    cancelConnection,
    closeConnectionMenu: () => { setConnectionCreateMenu(null); setContextNodeMenu(null) },
  })
  React.useEffect(() => {
    setContextNodeMenu(null)
    setConnectionCreateMenu(null)
  }, [activeCategoryId, setContextNodeMenu])

  React.useEffect(() => {
    if (!contextNodeMenu) return undefined
    const closeMenu = (event?: Event) => {
      const target = event?.target instanceof Element ? event.target : null
      if (target?.closest('.generation-canvas-v2__context-node-menu')) return
      setContextNodeMenu(null)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', closeMenu)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('blur', closeMenu)
    return () => {
      window.removeEventListener('pointerdown', closeMenu)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('blur', closeMenu)
    }
  }, [contextNodeMenu, setContextNodeMenu])

  React.useEffect(() => {
    if (!connectionCreateMenu) return undefined
    const closeMenu = () => {
      setConnectionCreateMenu(null)
      cancelConnection()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', closeMenu)
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('blur', closeMenu)
    return () => {
      window.removeEventListener('pointerdown', closeMenu)
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('blur', closeMenu)
    }
  }, [cancelConnection, connectionCreateMenu])

  React.useEffect(() => {
    if (!connectionCreateMenu) return
    if (!pendingConnectionSourceId) return
    if (pendingConnectionSourceId === connectionCreateMenu.sourceNodeId) return
    setConnectionCreateMenu(null)
  }, [connectionCreateMenu, pendingConnectionSourceId])

  const handleDropConnectionOnEmpty = React.useCallback(({
    sourceNodeId,
    sourceSide,
    stagePoint,
    canvasPoint,
  }: CanvasConnectionEmptyDrop) => {
    if (!useGenerationCanvasStore.getState().nodes.some((node) => node.id === sourceNodeId) || !stageRef.current) {
      cancelConnection()
      return
    }
    setContextNodeMenu(null)
    cancelConnection()
    setConnectionCreateMenu({
      sourceNodeId,
      sourceSide,
      stageX: stagePoint.x,
      stageY: stagePoint.y,
      canvasX: Math.round(canvasPoint.x),
      canvasY: Math.round(canvasPoint.y),
    })
  }, [cancelConnection, setContextNodeMenu, stageRef])

  const handleAddContextNode = (
    kind: GenerationNodeKind,
    menu: NonNullable<typeof contextNodeMenu>,
  ) => {
    setContextNodeMenu(null)
    if (!categoryAllowsCreation(activeCategoryId, kind)) return
    addNode({
      kind,
      position: { x: menu.canvasX, y: menu.canvasY },
      categoryId: activeCategoryId,
      exactPosition: true,
      select: true,
    })
  }

  const anchorNode = connectionCreateMenu && nodes.find(node => node.id === connectionCreateMenu.sourceNodeId)
  const connectionCreateKinds = React.useMemo(() =>
    connectionCreateMenu && anchorNode
      ? availableConnectionCreateKinds(anchorNode, connectionCreateMenu.sourceSide, allEdges)
      : [], [allEdges, anchorNode, connectionCreateMenu])

  const handleAddConnectedNode = (kind: GenerationNodeKind) => {
    if (!connectionCreateMenu || !anchorNode || !connectionCreateKinds.includes(kind)) return
    const sourceNodeId = connectionCreateMenu.sourceNodeId
    const sourceSide = connectionCreateMenu.sourceSide
    const input = connectedMediaInput(anchorNode, sourceSide, kind, useGenerationCanvasStore.getState().generationDefaults)
    if (!input) {
      toast(t('connection.unsupported'), 'info')
      setConnectionCreateMenu(null)
      return
    }
    const created = addNode({
      kind,
      ...input,
      position: { x: connectionCreateMenu.canvasX, y: connectionCreateMenu.canvasY },
      categoryId: activeCategoryId,
      exactPosition: true,
      select: false,
    })
    if (kind === 'whiteboard') requestWhiteboardAutoOpen(created.id)
    startConnection(sourceNodeId, sourceSide)
    completeNodeConnection(created.id)
    selectNode(created.id)
    setConnectionCreateMenu(null)
  }

  const handleAddConnectedDepthVideo = React.useCallback(() => {
    if (!connectionCreateMenu) return
    createDepthVideoNode(connectionCreateMenu.sourceNodeId, {
      x: connectionCreateMenu.canvasX,
      y: connectionCreateMenu.canvasY,
    })
    cancelConnection()
    setConnectionCreateMenu(null)
  }, [cancelConnection, connectionCreateMenu])

  const handleOpenConnectedChatAi = React.useCallback(() => {
    if (!connectionCreateMenu) return
    if (!connectCanvasNodeToChat(connectionCreateMenu.sourceNodeId, connectionCreateMenu.sourceSide))
      toast(t('generationCommon.scriptDocument.chatUnavailable'), 'info')
    cancelConnection()
    setConnectionCreateMenu(null)
  }, [cancelConnection, connectionCreateMenu, t])

  return {
    connectionCreateMenu,
    handleDropConnectionOnEmpty,
    menuProps: {
      activeCategoryId, contextMenu: contextNodeMenu, connectionMenu: connectionCreateMenu,
      connectionKinds: connectionCreateKinds,
      onPasteNodes: hasClipboard ? (menu: CanvasContextNodeMenu) => {
        setContextNodeMenu(null)
        useGenerationCanvasStore.getState().pasteNodes({ x: menu.canvasX, y: menu.canvasY }, activeCategoryId)
      } : undefined,
      onAddContextNode: handleAddContextNode,
      onAddConnectedNode: handleAddConnectedNode,
      onOpenConnectedChatAi: handleOpenConnectedChatAi,
      onAddConnectedDepthVideo: anchorNode && canDeriveDepthVideo(anchorNode) ? handleAddConnectedDepthVideo : undefined,
    },
  }
}
