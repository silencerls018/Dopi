import { uiText } from '../../../../electron/i18n/uiText'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconCheck, IconCopy, IconFolderOpen, IconLayersSubtract, IconTag, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { OxlycLocalAssetTarget } from '../../../media/oxlycLocalAssetUrl'
import { resolveNodeVisualTagMenuTargetIds } from './nodeVisualTagMenuTargets'
import { claimNodeContextMenu, releaseNodeContextMenu } from './nodeContextMenuSingleton'
import {
  NODE_VISUAL_TAG_COLORS,
  NODE_VISUAL_TAG_TARGET_CATEGORY,
  NODE_VISUAL_TAGS,
  NODE_AUDIO_TAGS,
  canNodeUseAudioTag,
  canNodeUseVisualTag,
  readNodeAudioTag,
  readNodeVisualTag,
  type NodeAudioTag,
  type NodeVisualTag,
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

const refreshedByAssetEvent = () => {}

type MenuPosition = { x: number; y: number }
type MenuSnapshot = MenuPosition & {
  targetNodeIds: string[]
  activeTag: NodeVisualTag | null
  hasAnyTag: boolean
  hasTaggableTargets: boolean
  activeAudioTag: NodeAudioTag | null
  hasAnyAudioTag: boolean
  hasAudioTaggableTargets: boolean
  isMultiTarget: boolean
  effectiveRevealTarget: OxlycLocalAssetTarget | null
  depthVideoSourceNodeId: string | null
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
  const applyVisualTagWithCategoryMirrors = useGenerationCanvasStore((state) => state.applyVisualTagWithCategoryMirrors)
  const duplicateNodesWithConnections = useGenerationCanvasStore((state) => state.duplicateNodesWithConnections)
  const [menuSnapshot, setMenuSnapshot] = React.useState<MenuSnapshot | null>(null)
  const menuOwnerRef = React.useRef<object>({})
  const closeMenu = React.useCallback(() => {
    setMenuSnapshot(null)
    releaseNodeContextMenu(menuOwnerRef.current)
  }, [])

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
      const taggableNodes = state.nodes.filter((node) => targetIdSet.has(node.id) && canNodeUseVisualTag(node))
      const targetTags = taggableNodes.map(readNodeVisualTag)
      const activeTag = targetTags.length > 0 && targetTags.every((tag) => tag === targetTags[0]) ? targetTags[0] : null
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
      const menuWidth = 176
      const nodesById = new Map(audioTaggableNodes.map(node => [node.id, node]))
      const clips = targetNodeIds.length > 1 ? targetNodeIds.flatMap(id => {
        const node = nodesById.get(id)
        if (node?.result?.type !== 'audio') return []
        return canvasNodeToAssetRefs(node).filter(asset => asset.renderUrl === node.result?.url).slice(0, 1)
      }) : []
      const audioJoinClips = clips.length === targetNodeIds.length ? readCachedAudioClassifications(clips, projectId) : []
      const menuHeight = (audioJoinClips.length ? 42 : 0) + 144 + (targetNodeIds.length > 1 ? 148 : 0) + (taggableNodes.length ? 170 : 0) + (audioTaggableNodes.length ? 142 : 0) + (effectiveRevealTarget ? 48 : 0) + (depthVideoSourceNodeId ? 42 : 0) + (audioTrimSourceNodeId ? 42 : 0)
      claimNodeContextMenu(menuOwnerRef.current, () => setMenuSnapshot(null))
      setMenuSnapshot({
        x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
        y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
        targetNodeIds,
        activeTag,
        hasAnyTag: targetTags.some(Boolean),
        hasTaggableTargets: taggableNodes.length > 0,
        activeAudioTag,
        hasAnyAudioTag: targetAudioTags.some(Boolean),
        hasAudioTaggableTargets: audioTaggableNodes.length > 0,
        isMultiTarget: targetNodeIds.length > 1,
        effectiveRevealTarget,
        depthVideoSourceNodeId,
        audioJoinClips,
        audioTrimSourceNodeId,
      })
    },
    [disabled, nodeId, nodeIds, projectId, revealTarget],
  )

  const applyTag = (tag: NodeVisualTag | null) => {
    if (!menuSnapshot) return
    // 菜单显示用打开时快照；真正写入时重读 live meta，避免覆盖打开菜单后发生的更新。
    const targetIds = new Set(menuSnapshot.targetNodeIds)
    const targetNodeIds = useGenerationCanvasStore.getState().nodes
      .filter((node) => targetIds.has(node.id) && canNodeUseVisualTag(node))
      .map((node) => node.id)
    applyVisualTagWithCategoryMirrors(targetNodeIds, tag, tag ? NODE_VISUAL_TAG_TARGET_CATEGORY[tag] : undefined)
    closeMenu()
  }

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

  const menu = menuSnapshot && typeof document !== 'undefined'
    ? createPortal(
        <div
          role="menu"
          data-node-visual-tag-menu="true"
          aria-label={t('generationCommon.nodeTag.menuAria')}
          className={cn(
            'fixed z-[10030] max-h-[calc(100vh-16px)] w-44 overflow-y-auto rounded-oxlyc border border-oxlyc-line',
            'bg-oxlyc-paper/95 p-1.5 shadow-oxlyc-lg backdrop-blur-[12px]',
          )}
          style={{ left: menuSnapshot.x, top: menuSnapshot.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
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
          {menuSnapshot.hasTaggableTargets ? (
            <>
              <div className="flex items-center gap-2 px-2 py-1.5 text-micro font-semibold text-oxlyc-ink-50">
                <IconTag size={14} aria-hidden="true" />
                {t(menuSnapshot.isMultiTarget ? 'generationCommon.nodeTag.addSelected' : 'generationCommon.nodeTag.add')}
              </div>
              <div className="ml-4 border-l border-oxlyc-line pl-2">
                {NODE_VISUAL_TAGS.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    role="menuitemradio"
                    aria-checked={menuSnapshot.activeTag === tag}
                    className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
                    onClick={() => applyTag(tag)}
                  >
                    <span className="h-3 w-3 rounded-full" style={{ backgroundColor: NODE_VISUAL_TAG_COLORS[tag] }} />
                    <span className="flex-1">{t(`generationCommon.nodeTag.${tag}`)}</span>
                    {menuSnapshot.activeTag === tag ? <IconCheck size={15} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
            </>
          ) : null}
          {menuSnapshot.hasAnyTag ? (
            <button
              type="button"
              role="menuitem"
              className="mt-1 flex w-full items-center gap-2 border-t border-oxlyc-line px-2 py-2 text-left text-body-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05"
              onClick={() => applyTag(null)}
            >
              <IconX size={14} aria-hidden="true" />
              {t(menuSnapshot.isMultiTarget ? 'generationCommon.nodeTag.clearSelected' : 'generationCommon.nodeTag.clear')}
            </button>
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

export function NodeVisualTagOutline({ color }: { color?: string }): JSX.Element | null {
  if (!color) return null
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[5] rounded-oxlyc ring-[3px] ring-inset"
      style={{ '--tw-ring-color': color } as React.CSSProperties}
      aria-hidden="true"
    />
  )
}
