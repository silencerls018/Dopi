import React from 'react'
import {
  pasteClipboardMediaToGenerationCanvas,
  showClipboardMediaPasteNotes,
} from '../adapters/clipboardImagePaste'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canvasPasteSource } from '../adapters/nodeClipboardMarker'
import { showUndoToast } from '../../../utils/showUndoToast'
import { toast } from '../../../ui/toast'
import i18n from '../../../i18n'
import { useCanvasOpeningStore } from '../loading/canvasOpeningStore'

type CanvasZoomShortcutInput = {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
}

export function canvasZoomShortcutDirection(input: CanvasZoomShortcutInput): -1 | 0 | 1 {
  if ((!input.ctrlKey && !input.metaKey) || input.altKey) return 0
  if (input.code === 'Equal' || input.code === 'NumpadAdd' || input.key === '+' || input.key === '=') return 1
  if (input.code === 'Minus' || input.code === 'NumpadSubtract' || input.key === '-' || input.key === '_') return -1
  return 0
}

export function isCanvasNumberedGroupShortcut(input: {
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}): boolean {
  return input.code === 'Digit1' && (input.ctrlKey || input.metaKey) && !input.altKey && !input.shiftKey
}

/**
 * 画布全局快捷键（从 GenerationCanvas 抽出，R9 防巨壳）。
 *
 * 三道前置守卫（缺一即出「快捷键被画布吞」类 bug，2026-06-12 用户复现）：
 * 1. 焦点在输入框/contenteditable → 全部放行（文本编辑自己的快捷键语义）；
 * 2. 画布隐藏时不抢——三个工作区共存挂载（WorkspaceSlot hidden 切换），
 *    否则创作/预览区按 Cmd+C/Z 会被隐藏画布劫持；
 * 3. 用户划选了非可编辑文本（助手消息/计划卡/节点提示词）→ Cmd+C/X 还给系统原生复制。
 */
export function useCanvasShortcuts(opts: {
  readOnly: boolean
  stageRef: React.RefObject<HTMLDivElement>
  selectedNodeIds: readonly string[]
  selectedGroupCount: number
  activeCategoryId: string
  /** 只用于清空（Escape）；签名收窄到 null 以兼容任意 ActiveEdge setState。 */
  setActiveEdge: (edge: null) => void
  cancelConnection: () => void
  deleteSelectedNodes: () => void
  groupSelectedNodes: () => void
  promptGroupSelectedNodes: () => void
  ungroupSelectedNodes: () => void
  copySelectedNodes: (nodeIds: readonly string[]) => void
  pasteNodes: (basePosition: { x: number; y: number }, targetCategoryId: string) => void
  getPastePosition: () => { x: number; y: number }
  zoomByStep: (direction: -1 | 1) => void
  undo: () => void
  redo: () => void
}): void {
  const {
    readOnly,
    stageRef,
    selectedNodeIds,
    selectedGroupCount,
    activeCategoryId,
    setActiveEdge,
    cancelConnection,
    deleteSelectedNodes,
    groupSelectedNodes,
    promptGroupSelectedNodes,
    ungroupSelectedNodes,
    copySelectedNodes,
    pasteNodes,
    getPastePosition,
    zoomByStep,
    undo,
    redo,
  } = opts
  const pasteFallbackTimerRef = React.useRef<number | null>(null)
  // Position updates can rebuild the visible ID list on every drag frame.
  // Keep the global keyboard and clipboard listeners stable while that happens.
  const visibleSelection = React.useRef(selectedNodeIds)
  React.useLayoutEffect(() => { visibleSelection.current = selectedNodeIds }, [selectedNodeIds])

  React.useEffect(() => {
    if (readOnly) return undefined
    const clearPasteFallback = () => {
      if (pasteFallbackTimerRef.current === null) return
      window.clearTimeout(pasteFallbackTimerRef.current)
      pasteFallbackTimerRef.current = null
    }
    const shouldIgnoreCanvasShortcut = (target: EventTarget | null): boolean => {
      if (document.querySelector('[data-screenshot-crop]') || stageRef.current?.querySelector('.canvas-end-time__camera-surface')) return true
      if (useCanvasOpeningStore.getState().reading || stageRef.current?.closest('[inert]')) return true
      // Derived canvases own their selection and viewport; never edit hidden main-canvas selections.
      if (stageRef.current?.closest('.generation-canvas-v2__main')?.querySelector('[data-canvas-orb-board]')) return true
      if (document.querySelector('[data-oxlyc-whiteboard-modal="true"]')) return true
      const editing = (element: EventTarget | null) => element instanceof Element &&
        (element.closest('input, textarea, select, [data-canvas-keyboard-lock], [role="textbox"], [contenteditable]:not([contenteditable="false"])') ||
          (element instanceof HTMLElement && element.isContentEditable))
      if (editing(target) || editing(document.activeElement)) return true
      if (!stageRef.current || stageRef.current.offsetParent === null) return true
      return false
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || shouldIgnoreCanvasShortcut(event.target)) return
      const key = event.key.toLowerCase()
      const mod = event.metaKey || event.ctrlKey
      const selectedNodeCount = visibleSelection.current.length
      const hasTextSelection = !(window.getSelection()?.isCollapsed ?? true)
      if (event.key === 'Escape') {
        setActiveEdge(null)
        cancelConnection()
        return
      }
      if (event.key === 'Delete' && !mod && !event.altKey && !event.shiftKey && !event.repeat) {
        if (!selectedNodeCount) return
        event.preventDefault()
        const removedCount = selectedNodeCount
        deleteSelectedNodes()
        // 误删安全网（fb-20260724：画板衍生截图与原图在画布上无区分，框选一键 del 把原图也删了）。
        // 删除照常发生，但删**多个**时给可点撤销的 toast（复用画布 undo）——单个删除很明确、不打扰；
        // 多选才是批量误删的入口。这是通用护栏，覆盖所有多选误删，不止画板场景（P2 整类不复发）。
        if (removedCount > 1) {
          showUndoToast({
            message: i18n.t('generationCommon.canvas.deletedNodesUndo', { count: removedCount }),
            onUndo: undo,
          })
        }
        return
      }
      if (!mod) return
      if (isCanvasNumberedGroupShortcut(event)) {
        if (selectedNodeCount < 2) return
        event.preventDefault()
        promptGroupSelectedNodes()
        return
      }
      const zoomDirection = canvasZoomShortcutDirection(event)
      if (zoomDirection !== 0) {
        event.preventDefault()
        zoomByStep(zoomDirection)
        return
      }
      if (key === 'g' && event.shiftKey) {
        if (!selectedGroupCount) return
        event.preventDefault()
        ungroupSelectedNodes()
        return
      }
      if (key === 'g') {
        if (selectedNodeCount < 2) return
        event.preventDefault()
        groupSelectedNodes()
        return
      }
      // v0.7.5: Cmd+A 全选当前分类
      if (key === 'a') {
        event.preventDefault()
        useGenerationCanvasStore.getState().selectAllNodes(activeCategoryId)
        return
      }
      if ((key === 'c' || key === 'd') && !event.altKey && !event.shiftKey) {
        if (!selectedNodeCount || hasTextSelection) return
        event.preventDefault()
        if (event.repeat) return
        if (key === 'c') copySelectedNodes(visibleSelection.current)
        else useGenerationCanvasStore.getState().duplicateNodesWithConnections(visibleSelection.current)
        return
      }
      if (key === 'v') {
        clearPasteFallback()
        pasteFallbackTimerRef.current = window.setTimeout(() => {
          pasteFallbackTimerRef.current = null
          if (!shouldIgnoreCanvasShortcut(document.activeElement)) pasteNodes(getPastePosition(), activeCategoryId)
        }, 120)
        return
      }
      if (key === 'z' && event.shiftKey) {
        event.preventDefault()
        redo()
        return
      }
      if (key === 'z') {
        event.preventDefault()
        undo()
        return
      }
      if (key === 'y') {
        event.preventDefault()
        redo()
      }
    }
    const handlePaste = (event: ClipboardEvent) => {
      clearPasteFallback()
      if (event.defaultPrevented || shouldIgnoreCanvasShortcut(event.target)) return
      event.preventDefault()
      const pastePosition = getPastePosition()
      const source = canvasPasteSource(event.clipboardData)
      if (source === 'nodes') pasteNodes(pastePosition, activeCategoryId)
      if (source !== 'external') return
      void pasteClipboardMediaToGenerationCanvas({
        clipboardData: event.clipboardData,
        basePosition: pastePosition,
        categoryId: activeCategoryId,
      }).then((result) => {
        showClipboardMediaPasteNotes(result)
      }).catch(() => toast(i18n.t('generationCommon.nodeTag.mediaPasteFailed'), 'error'))
    }
    const offDesktopZoom = window.oxlycDesktop?.window?.onCanvasZoomShortcut?.((direction) => {
      if (!stageRef.current || stageRef.current.offsetParent === null || stageRef.current.closest('[inert]')) return
      if (stageRef.current.querySelector('.canvas-end-time__camera-surface')) return
      zoomByStep(direction)
    })
    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('paste', handlePaste)
    return () => {
      clearPasteFallback()
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('paste', handlePaste)
      offDesktopZoom?.()
    }
  }, [
    activeCategoryId,
    cancelConnection,
    copySelectedNodes,
    deleteSelectedNodes,
    getPastePosition,
    groupSelectedNodes,
    pasteNodes,
    promptGroupSelectedNodes,
    readOnly,
    redo,
    selectedGroupCount,
    setActiveEdge,
    stageRef,
    undo,
    ungroupSelectedNodes,
    zoomByStep,
  ])
}
