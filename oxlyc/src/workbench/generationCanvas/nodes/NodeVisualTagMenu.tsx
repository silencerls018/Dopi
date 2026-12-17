import { uiText } from '../../../../electron/i18n/uiText'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconCheck, IconCopy, IconFileText, IconFolderOpen, IconLayersSubtract, IconTag, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { CANVAS_EDITION } from '../../../canvasEdition'
import { useScriptReturn } from '../../creation/scriptLinks'
import { CategoryMoveMenu } from './CategoryMoveMenu'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useWorkbenchStore } from '../../workbenchStore'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { OxlycLocalAssetTarget } from '../../../media/oxlycLocalAssetUrl'
import { resolveNodeVisualTagMenuTargetIds } from './nodeVisualTagMenuTargets'
import { claimNodeContextMenu, releaseNodeContextMenu } from './nodeContextMenuSingleton'
import {
  NODE_AUDIO_TAGS,
  canNodeUseAudioTag,
  canNodeUseVisualTag,
  readNodeAudioTag,
  readNodeVisualTag,
  type NodeAudioTag,
  withNodeAudioTag,
} from './nodeVisualTag'
import { canDeriveDepthVideo, createDepthVideoNode } from './depthVideoNode'
import { SelectionTidyOptions } from '../components/SelectionTidyMenu'
import { readCachedAudioClassifications, saveAudioClassifications } from '../../assets/audioClassifications'
import { JoinAudioMenuItem } from '../../assets/JoinAudioMenuItem'
import { canvasNodeToAssetRefs, type AssetRef } from '../../assets/assetTypes'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { toast } from '../../../ui/toast'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { useAudioTrimDialog } from '../../assets/useAudioTrimDialog'
import { isScriptDocumentNode } from '../model/scriptDocument'
import { queueCanvasNodeForChat } from '../components/canvasChatConnectionTarget'

const refreshedByAssetEvent = () => {}

type MenuPosition = { x: number; y: number }
type MenuSnapshot = MenuPosition & {
  targetNodeIds: string[]
  source: HTMLElement
  sourceCategory: string
  hasAnyTag: boolean
  hasTaggableTargets: boolean
  activeAudioTag: NodeAudioTag | null
  hasAnyAudioTag: boolean
  hasAudioTaggableTargets: boolean
  isMultiTarget: boolean
  effectiveRevealTarget: OxlycLocalAssetTarget | null
  depthVideoSourceNodeId: string | null
  documentId: string | null
  audioJoinClips: AssetRef[]
  audioTrimSourceNodeId: string | null
}

export function useNodeVisualTagMenu({
  nodeId,
  nodeIds,
  disabled = false,
  revealTarget,
}: {
  nodeId?: string
  nodeIds?: readonly string[]
  disabled?: boolean
  revealTarget?: OxlycLocalAssetTarget | null
}): {
  onContextMenu: React.MouseEventHandler<HTMLElement>
  menu: React.ReactNode
} {
  const { t } = useTranslation()
  const projectId = useProjectCanvasStore(state => state.projectId)
  const trim = useAudioTrimDialog(projectId, refreshedByAssetEvent)
  const updateNodes = useGenerationCanvasStore((state) => state.updateNodes)
  const duplicateNodesWithConnections = useGenerationCanvasStore((state) => state.duplicateNodesWithConnections)
  const [menuSnapshot, setMenuSnapshot] = React.useState<MenuSnapshot | null>(null)
  const menuRef = React.useRef<HTMLDivElement>(null)
  const menuOwnerRef = React.useRef<object>({})
  const closeMenu = React.useCallback(() => {
    setMenuSnapshot(null)
    releaseNodeContextMenu(menuOwnerRef.current)
  }, [])

  // Measure the actual menu, including custom categories, before the first paint.
  React.useLayoutEffect(() => {
    const menu = menuRef.current
    if (!menu || !menuSnapshot) return
    const { width, height } = menu.getBoundingClientRect()
    menu.style.left = Math.max(8, Math.min(menuSnapshot.x, window.innerWidth - width - 8)) + 'px'
    menu.style.top = Math.max(8, Math.min(menuSnapshot.y, window.innerHeight - height - 8)) + 'px'
  }, [menuSnapshot])

  React.useEffect(() => {
    if (!menuSnapshot) return
    const closeOnOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-node-visual-tag-menu="true"]')) return
      closeMenu()
    }
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') closeMenu() }
    // 节点拖动会阻止 pointerdown 冒泡；捕获阶段关闭，才能覆盖“点击另一个节点”。
    window.addEventListener('pointerdown', closeOnOutsidePointerDown, true)
    window.addEventListener('blur', closeMenu)
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      window.removeEventListener('pointerdown', closeOnOutsidePointerDown, true)
      window.removeEventListener('blur', closeMenu)
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [closeMenu, menuSnapshot])

  React.useEffect(() => () => releaseNodeContextMenu(menuOwnerRef.current), [])

  const onContextMenu = React.useCallback<React.MouseEventHandler<HTMLElement>>(
    (event) => {
      if (disabled) return
      const eventTarget = event.target
      if (eventTarget instanceof Element && eventTarget.closest('input, textarea, [contenteditable="true"], [data-prompt-editor-menu="true"]')) return
      event.preventDefault()
      event.stopPropagation()
      // 菜单关闭时不订阅整张 nodes 表。只有用户真正打开菜单时才读一次当前快照，
      // 避免任一节点每帧移动都让所有节点菜单重渲染。
      const state = useGenerationCanvasStore.getState()
      const targetNodeIds = resolveNodeVisualTagMenuTargetIds({
        nodeId,
        nodeIds,
        nodes: state.nodes,
        selectedNodeIds: state.selectedNodeIds,
      })
      const targetIdSet = new Set(targetNodeIds)
      const sourceCategory = useWorkbenchStore.getState().activeCategoryId
      const taggableNodes = state.nodes.filter((node) => targetIdSet.has(node.id) && (node.categoryId || 'shots') === sourceCategory &&
        !node.meta?.projectReferenceProxy && canNodeUseVisualTag(node))
      const audioTaggableNodes = state.nodes.filter((node) => targetIdSet.has(node.id) && canNodeUseAudioTag(node))
      const targetAudioTags = audioTaggableNodes.flatMap((node) => {
        const assets = readCachedAudioClassifications(canvasNodeToAssetRefs(node), useProjectCanvasStore.getState().projectId)
          .filter((asset) => asset.kind === 'audio')
        return assets.length ? assets.map((asset) => asset.audioTag || null) : [readNodeAudioTag(node)]
      })
      const activeAudioTag = targetAudioTags.length > 0 && targetAudioTags.every((tag) => tag === targetAudioTags[0]) ? targetAudioTags[0] : null
      const effectiveRevealTarget = targetNodeIds.length === 1 ? revealTarget ?? null : null
      const singleTargetNode = targetNodeIds.length === 1 ? state.nodes.find((item) => item.id === targetNodeIds[0]) : undefined
      const depthVideoSourceNodeId = canDeriveDepthVideo(singleTargetNode) ? singleTargetNode!.id : null
      const audioTrimSourceNodeId = singleTargetNode?.result?.type === 'audio' && singleTargetNode.result.url ? singleTargetNode.id : null
      const nodesById = new Map(audioTaggableNodes.map(node => [node.id, node]))
      const clips = targetNodeIds.length > 1 ? targetNodeIds.flatMap(id => {
        const node = nodesById.get(id)
        if (node?.result?.type !== 'audio') return []
        return canvasNodeToAssetRefs(node).filter(asset => asset.renderUrl === node.result?.url).slice(0, 1)
      }) : []
      const audioJoinClips = clips.length === targetNodeIds.length ? readCachedAudioClassifications(clips, projectId) : []
      claimNodeContextMenu(menuOwnerRef.current, () => setMenuSnapshot(null))
      setMenuSnapshot({
        x: event.clientX,
        y: event.clientY,
        targetNodeIds,
        source: event.currentTarget,
        sourceCategory,
        hasAnyTag: taggableNodes.some(readNodeVisualTag),
        hasTaggableTargets: taggableNodes.length > 0,
        activeAudioTag,
        hasAnyAudioTag: targetAudioTags.some(Boolean),
        hasAudioTaggableTargets: audioTaggableNodes.length > 0,
        isMultiTarget: targetNodeIds.length > 1,
        effectiveRevealTarget,
        depthVideoSourceNodeId,
        documentId: isScriptDocumentNode(singleTargetNode) ? singleTargetNode!.id : null,
        audioJoinClips,
        audioTrimSourceNodeId,
      })
    },
    [disabled, nodeId, nodeIds, projectId, revealTarget],
  )

  const applyAudioTag = async (tag: NodeAudioTag | null) => {
    if (!menuSnapshot) return
    const targetIds = new Set(menuSnapshot.targetNodeIds)
    const targets = useGenerationCanvasStore.getState().nodes.filter((node) => targetIds.has(node.id) && canNodeUseAudioTag(node))
    const projectId = useProjectCanvasStore.getState().projectId
    const canvasId = useProjectCanvasStore.getState().activeCanvasId
    closeMenu()
    try { await saveAudioClassifications(projectId, targets.flatMap(canvasNodeToAssetRefs), tag) }
    catch (error) { toast(error instanceof Error ? error.message : uiText('couldNotSaveAudioClassification'), 'error'); return }
    if (useProjectCanvasStore.getState().projectId !== projectId || useProjectCanvasStore.getState().activeCanvasId !== canvasId) return
    const updates = useGenerationCanvasStore.getState().nodes.filter((node) => targetIds.has(node.id))
      .map((node) => ({ nodeId: node.id, patch: { meta: withNodeAudioTag(node.meta, tag) } }))
    updateNodes(updates)
  }

  const link = !CANVAS_EDITION && menuSnapshot?.targetNodeIds.length === 1
    ? useWorkbenchStore.getState().workbenchDocument.canvasLinks?.find(item =>
      item.nodeId === menuSnapshot.targetNodeIds[0] && item.canvasId === useProjectCanvasStore.getState().activeCanvasId)
    : undefined
  const menu = menuSnapshot && typeof document !== 'undefined'
    ? createPortal(
        <div
          role="menu"
          data-node-visual-tag-menu="true"
          aria-label={t('generationCommon.nodeTag.menuAria')}
          ref={menuRef}
          className="node-category-menu fixed z-[10030] max-h-[calc(100vh-16px)] overflow-y-auto border border-oxlyc-line bg-oxlyc-paper p-1.5 shadow-oxlyc-lg"
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {menuSnapshot.documentId && <button type="button" role="menuitem"
            className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm hover:bg-oxlyc-ink-05"
            onClick={() => {
              if (!queueCanvasNodeForChat(menuSnapshot.documentId!))
                toast(t('generationCommon.scriptDocument.chatUnavailable'), 'info')
              closeMenu()
            }}>
            <DotMatrixIcon name="bot" size={16} />
            {t('generationCommon.scriptDocument.handoff')}
          </button>}
          {link && <button type="button" role="menuitem"
            className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm hover:bg-oxlyc-ink-05"
            onClick={() => {
              closeMenu()
              const wb = useWorkbenchStore.getState()
              if (projectId !== useProjectCanvasStore.getState().projectId || !wb.workbenchDocument.canvasLinks?.includes(link)) return
              useScriptReturn.setState({ request: { projectId, link } })
              wb.setStoryboardEditorOpen(false)
              wb.setWorkspaceMode('creation')
            }}><IconFileText size={15} />{t('creationAi.studio.showSource')}</button>}
          {menuSnapshot.hasTaggableTargets && <CategoryMoveMenu
            nodeIds={menuSnapshot.targetNodeIds}
            source={menuSnapshot.source}
            sourceCategory={menuSnapshot.sourceCategory}
            hasTag={menuSnapshot.hasAnyTag}
            onClose={closeMenu}
          />}
          <button
            type="button"
            role="menuitem"
            className="mb-1 flex w-full items-center gap-2 border-b border-oxlyc-line px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
            onClick={() => {
              duplicateNodesWithConnections(menuSnapshot.targetNodeIds)
              closeMenu()
            }}
          >
            <IconCopy size={15} aria-hidden="true" />
            {t(menuSnapshot.isMultiTarget ? 'generationCommon.nodeTag.duplicateSelected' : 'generationCommon.nodeTag.duplicate')}
          </button>
          <button type="button" role="menuitem" className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm hover:bg-oxlyc-ink-05"
            onClick={() => {
              const store = useGenerationCanvasStore.getState()
              for (const id of menuSnapshot.targetNodeIds) {
                if (store.nodes.some(node => node.id === id && !node.locked)) store.deleteNode(id)
              }
              closeMenu()
            }}><IconX size={15} />{t('generationCommon.nodeTag.removeFromCanvas')}</button>
          {menuSnapshot.isMultiTarget ? <div className="mb-1 border-b border-oxlyc-line pb-1" data-selection-tidy-context="true">
            <div className="px-2 py-1 text-micro text-oxlyc-ink-60">{t('generationCommon.selectionTidy.action')}</div>
            <SelectionTidyOptions nodeIds={menuSnapshot.targetNodeIds} onClose={closeMenu} />
          </div> : null}
          <JoinAudioMenuItem clips={menuSnapshot.audioJoinClips} projectId={projectId} onClose={closeMenu} />
          {menuSnapshot.audioTrimSourceNodeId && <button type="button" role="menuitem"
            className="mb-1 flex w-full items-center gap-2 border-b border-oxlyc-line px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
            onClick={() => {
              const node = useGenerationCanvasStore.getState().nodes.find(item => item.id === menuSnapshot.audioTrimSourceNodeId)
              if (node) {
                const asset = readCachedAudioClassifications(canvasNodeToAssetRefs(node), projectId)
                  .find(item => item.kind === 'audio' && item.renderUrl === node.result?.url)
                if (asset) trim.open(asset)
              }
              closeMenu()
            }}><DotMatrixIcon name="cutout" size={16} />{t('assetLibrary.trim.title')}</button>}
          {menuSnapshot.depthVideoSourceNodeId ? (
            <button
              type="button"
              role="menuitem"
              className="mb-1 flex w-full items-center gap-2 border-b border-oxlyc-line px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-accent-soft hover:text-oxlyc-accent"
              onClick={() => {
                createDepthVideoNode(menuSnapshot.depthVideoSourceNodeId!)
                closeMenu()
              }}
            >
              <IconLayersSubtract size={15} aria-hidden="true" />
              {uiText('generateDepthVideo')}</button>
          ) : null}
          {menuSnapshot.hasAudioTaggableTargets ? (
            <>
              <div className="mt-1 flex items-center gap-2 border-t border-oxlyc-line px-2 py-1.5 text-micro font-semibold text-oxlyc-ink-50">
                <IconTag size={14} aria-hidden="true" />
                {t('generationCommon.nodeTag.audioClassify')}
              </div>
              <div className="ml-4 border-l border-oxlyc-line pl-2">
                {NODE_AUDIO_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    role="menuitemradio"
                    aria-checked={menuSnapshot.activeAudioTag === tag}
                    className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
                    onClick={() => applyAudioTag(tag)}
                  >
                    <span className="flex-1">{t(`generationCommon.nodeTag.${tag}`)}</span>
                    {menuSnapshot.activeAudioTag === tag ? <IconCheck size={15} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {menuSnapshot.hasAnyAudioTag ? (
            <button
              type="button"
              role="menuitem"
              className="mt-1 flex w-full items-center gap-2 border-t border-oxlyc-line px-2 py-2 text-left text-body-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05"
              onClick={() => applyAudioTag(null)}
            >
              <IconX size={14} aria-hidden="true" />
              {t('generationCommon.nodeTag.clearAudio')}
            </button>
          ) : null}
          {menuSnapshot.effectiveRevealTarget ? (
            <button
              type="button"
              role="menuitem"
              className="mt-1 flex w-full items-center gap-2 border-t border-oxlyc-line px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
              onClick={() => {
                void getDesktopBridge()?.workspace.revealFile(menuSnapshot.effectiveRevealTarget!)
                closeMenu()
              }}
            >
              <IconFolderOpen size={15} aria-hidden="true" />
              {t('generationCommon.nodeTag.revealFile')}
            </button>
          ) : null}
        </div>,
        document.body,
      )
    : null

  return { onContextMenu, menu: <>{menu}{trim.dialog}</> }
}
