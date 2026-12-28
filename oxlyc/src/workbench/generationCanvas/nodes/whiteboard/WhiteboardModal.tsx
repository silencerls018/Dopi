import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconBrush } from '@tabler/icons-react'
import { cn } from '../../../../utils/cn'
import { WorkbenchButton } from '../../../../design'
import { toast } from '../../../../ui/toast'
import { FULLSCREEN_Z_INDEX } from '../../../../ui/fullscreenLayer'
import type {
  GenerationCanvasEdge,
  GenerationCanvasNode,
  GenerationNodeResult,
} from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { persistNodeImageFile } from '../../adapters/persistNodeImage'
import WhiteboardDrawingTool, { type WhiteboardDrawingToolHandle } from './WhiteboardDrawingTool'
import type { WhiteboardResultLibraryItem } from './whiteboardTypes'
import type { WhiteboardInitialImage, WhiteboardState } from './whiteboardTypes'
import { readWhiteboardState, serializeWhiteboardState } from './whiteboardState'
import { getCanvasDimensions, type ToolKey } from './lib/canvas'
import { mediaNodeSize } from '../nodeSizing'
import { mergeGenerationResultHistory } from '../../model/generationResultHistory'
import { useBodyScrollLock } from '../../../../ui/useBodyScrollLock'

type WhiteboardModalProps = {
  nodeId: string
  sourceKind: 'whiteboard' | 'image'
  nodeTitle?: string
  initialState?: WhiteboardState
  initialImage?: WhiteboardInitialImage
  initialTool?: ToolKey
  /** 图片经连线派生出的画板：完成时与相机按钮一样输出新图片节点，不覆盖上游原图。 */
  deriveImageOnComplete?: boolean
  onClose: () => void
}

function makeWhiteboardSnapshotResult(nodeId: string, url: string): GenerationNodeResult {
  return {
    id: `whiteboard-snapshot-${nodeId}-${Date.now()}`,
    type: 'image',
    url,
    createdAt: Date.now(),
  }
}

function dimensionsForWhiteboardState(state: WhiteboardState | null): ReturnType<typeof getCanvasDimensions> | null {
  return state ? getCanvasDimensions(state.activeRatio, 1280) : null
}

function isSameWhiteboardState(a: WhiteboardState | undefined, b: WhiteboardState | null): boolean {
  if (!a || !b) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

export default function WhiteboardModal({
  nodeId,
  sourceKind,
  nodeTitle,
  initialState,
  initialImage,
  initialTool,
  deriveImageOnComplete = false,
  onClose,
}: WhiteboardModalProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const drawingRef = React.useRef<WhiteboardDrawingToolHandle | null>(null)
  const [screenshotBusy, setScreenshotBusy] = React.useState(false)
  const addNode = useGenerationCanvasStore((state) => state.addNode)
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const connectNodes = useGenerationCanvasStore((state) => state.connectNodes)
  // Zustand 5 reads selectors as snapshots. Derive new arrays only after reading stable graph references.
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const edges = useGenerationCanvasStore((state) => state.edges)
  const sourceNode = React.useMemo(() => nodes.find((node) => node.id === nodeId), [nodes, nodeId])
  const fallbackName = t('generationCommon.whiteboard.imageResult')
  const canvasImageItems = React.useMemo(
    () => getAllCanvasImageResults(nodes, nodeId, fallbackName),
    [nodes, nodeId, fallbackName],
  )
  const resultItems = React.useMemo(
    () => getConnectedImageResults(nodes, edges, nodeId, fallbackName),
    [nodes, edges, nodeId, fallbackName],
  )
  const savingRef = React.useRef(false)

  useBodyScrollLock()

  const persistWhiteboardState = React.useCallback(
    (stateOverride?: WhiteboardState | null) => {
      const nextState = drawingRef.current?.getState()
      const serializedState = stateOverride || nextState
      if (!serializedState) return null
      const latest = useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)
      updateNode(nodeId, {
        meta: {
          ...(latest?.meta || {}),
          whiteboardState: serializeWhiteboardState(serializedState),
        },
      })
      return serializeWhiteboardState(serializedState)
    },
    [nodeId, updateNode],
  )

  const exitFullscreenIfNeeded = React.useCallback(() => {
    if (typeof document !== 'undefined' && document.fullscreenElement) {
      void document.exitFullscreen()
    }
  }, [])

  const captureFile = React.useCallback(() => {
    const filename = `Dopi-whiteboard-${new Date().toISOString().replace(/[:.]/g, '-')}.png`
    if (!drawingRef.current) throw new Error(t('generationCommon.whiteboard.canvasNotReady'))
    return drawingRef.current.captureViewportFile(filename)
  }, [t])

  const saveImageWhiteboardSnapshot = React.useCallback(
    async (whiteboardState: WhiteboardState | null, options?: { skipIfUnchanged?: boolean }) => {
      const latestSource = useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)
      if (!latestSource) throw new Error(t('generationCommon.whiteboard.imageNodeMissing'))
      const serializedState = whiteboardState ? serializeWhiteboardState(whiteboardState) : null
      if (
        options?.skipIfUnchanged &&
        serializedState &&
        isSameWhiteboardState(readWhiteboardState(latestSource), serializedState)
      ) {
        return false
      }

      const file = await captureFile()
      const snapshotUrl = await persistNodeImageFile(file, nodeId)
      if (!snapshotUrl) throw new Error(t('generationCommon.whiteboard.snapshotSaveFailed'))

      const dimensions = dimensionsForWhiteboardState(serializedState)
      const snapshotResult = makeWhiteboardSnapshotResult(nodeId, snapshotUrl)
      const snapshotSize = dimensions
        ? mediaNodeSize(dimensions.width, dimensions.height, latestSource.size?.width)
        : null
      updateNode(nodeId, {
        result: snapshotResult,
        history: mergeGenerationResultHistory(snapshotResult, latestSource.result, latestSource.history),
        status: 'success',
        error: undefined,
        progress: undefined,
        ...(snapshotSize && latestSource.meta?.userResized !== true
          ? { size: { width: snapshotSize.width, height: snapshotSize.height } }
          : {}),
        meta: {
          ...(latestSource.meta || {}),
          source: 'whiteboard-edit',
          localOnly: false,
          uploadStatus: 'uploaded',
          ...(serializedState ? { whiteboardState: serializedState } : {}),
          ...(dimensions
            ? {
                imageWidth: dimensions.width,
                imageHeight: dimensions.height,
                imageAspectRatio: dimensions.width / Math.max(1, dimensions.height),
                previewHeight: snapshotSize?.previewHeight ?? latestSource.meta?.previewHeight,
              }
            : {}),
        },
      })
      return true
    },
    [captureFile, nodeId, t, updateNode],
  )

  const handleCreateScreenshotNode = React.useCallback(async (): Promise<boolean> => {
    if (screenshotBusy) return false
    setScreenshotBusy(true)
    try {
      const currentWhiteboardState = drawingRef.current?.getState() || null
      if (sourceKind === 'image') {
        await saveImageWhiteboardSnapshot(currentWhiteboardState)
        toast(t('generationCommon.whiteboard.savedPrimary'), 'success')
        return true
      }

      persistWhiteboardState(currentWhiteboardState)
      const file = await captureFile()
      const snapshotUrl = await persistNodeImageFile(file, nodeId)
      if (!snapshotUrl) throw new Error(t('generationCommon.whiteboard.snapshotSaveFailed'))

      const latestState = useGenerationCanvasStore.getState()
      const latestSource = latestState.nodes.find((node) => node.id === nodeId)
      const dimensions = dimensionsForWhiteboardState(currentWhiteboardState)

      const created = addNode({
        kind: 'image',
        title: t('generationCommon.whiteboard.screenshotName', {
          title: latestSource?.title || t('generationCommon.whiteboard.title'),
        }),
        prompt: '',
        position: {
          x: Math.round((latestSource?.position.x || 120) + (latestSource?.size?.width || 320) + 80),
          y: Math.round((latestSource?.position.y || 360) + 260),
        },
        categoryId: latestSource?.categoryId || 'shots',
        select: false,
        meta: {
          source: 'whiteboard-screenshot',
          sourceNodeId: nodeId,
          ...(dimensions ? { imageWidth: dimensions.width, imageHeight: dimensions.height } : {}),
        },
      })
      const snapshotResult = makeWhiteboardSnapshotResult(created.id, snapshotUrl)
      updateNode(created.id, {
        result: snapshotResult,
        history: [snapshotResult],
        status: 'success',
        meta: {
          ...(created.meta || {}),
          source: 'whiteboard-screenshot',
          sourceNodeId: nodeId,
          ...(dimensions ? { imageWidth: dimensions.width, imageHeight: dimensions.height } : {}),
        },
      })
      if (sourceKind === 'whiteboard') {
        const latestSourceAfterCreate = useGenerationCanvasStore.getState().nodes.find((node) => node.id === nodeId)
        updateNode(nodeId, {
          result: snapshotResult,
          history: [
            snapshotResult,
            ...(latestSourceAfterCreate?.history || []).filter((entry) => entry.id !== snapshotResult.id),
          ],
          status: 'success',
        })
      }
      connectNodes(nodeId, created.id, 'reference')
      toast(t('generationCommon.whiteboard.screenshotCreated'), 'success')
      return true
    } catch (error) {
      toast(
        error instanceof Error && error.message ? error.message : t('generationCommon.whiteboard.screenshotFailed'),
        'error',
      )
      return false
    } finally {
      setScreenshotBusy(false)
    }
  }, [
    addNode,
    captureFile,
    connectNodes,
    nodeId,
    persistWhiteboardState,
    saveImageWhiteboardSnapshot,
    screenshotBusy,
    sourceKind,
    t,
    updateNode,
  ])

  const handleClose = React.useCallback(() => {
    if (savingRef.current) return
    const currentWhiteboardState = drawingRef.current?.getState() || null
    if (sourceKind !== 'image' && !deriveImageOnComplete) {
      persistWhiteboardState(currentWhiteboardState)
      exitFullscreenIfNeeded()
      onClose()
      return
    }
    savingRef.current = true
    if (deriveImageOnComplete && sourceKind === 'whiteboard') {
      void handleCreateScreenshotNode().then((created) => {
        if (!created) {
          savingRef.current = false
          return
        }
        exitFullscreenIfNeeded()
        onClose()
      })
      return
    }
    setScreenshotBusy(true)
    void (async () => {
      try {
        const saved = await saveImageWhiteboardSnapshot(currentWhiteboardState, { skipIfUnchanged: true })
        if (saved) toast(t('generationCommon.whiteboard.savedPrimary'), 'success')
        exitFullscreenIfNeeded()
        onClose()
      } catch (error) {
        savingRef.current = false
        setScreenshotBusy(false)
        toast(
          error instanceof Error && error.message ? error.message : t('generationCommon.whiteboard.saveFailed'),
          'error',
        )
      }
    })()
  }, [deriveImageOnComplete, exitFullscreenIfNeeded, handleCreateScreenshotNode, onClose, persistWhiteboardState, saveImageWhiteboardSnapshot, sourceKind, t])

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      handleClose()
    }
    window.addEventListener('keydown', onKeyDown, { capture: true })
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true })
  }, [handleClose])

  const shell = (
    <div
      data-oxlyc-whiteboard-modal="true"
      className={cn(
        'workbench-shell fixed inset-0 isolate flex h-[100dvh] w-screen flex-col overflow-hidden',
        'bg-[var(--workbench-bg)] text-[var(--workbench-ink)] font-[var(--oxlyc-font-sans)]',
      )}
      style={{ zIndex: FULLSCREEN_Z_INDEX }}
      role="dialog"
      aria-modal="true"
      aria-label={t('generationCommon.whiteboard.title')}
      onContextMenu={(event) => event.preventDefault()}
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <header className="relative z-[2] flex min-h-[52px] shrink-0 items-center gap-3 border-b border-[var(--workbench-border)] bg-[var(--workbench-surface-solid)] px-4 shadow-oxlyc-sm">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <IconBrush size={18} className="shrink-0 text-[var(--workbench-muted)]" />
          <div className="min-w-0 truncate text-body-sm font-medium text-[var(--workbench-ink)]">
            {nodeTitle || sourceNode?.title || t('generationCommon.whiteboard.title')}
          </div>
        </div>
        {/* 「完成」而非裸 X：关闭即自动保存（handleClose），用户反馈「编辑之后不知道怎么办」——
            文字明示出口语义（2026-08-07 飞书反馈）。 */}
        <WorkbenchButton
          variant="primary"
          className="h-8 min-h-8 rounded-oxlyc-sm px-3"
          title={t('generationCommon.whiteboard.doneAria')}
          aria-label={t('generationCommon.whiteboard.doneAria')}
          onClick={handleClose}
        >
          {t('generationCommon.whiteboard.done')}
        </WorkbenchButton>
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--workbench-bg)]">
        <div className="min-h-0 flex-1 overflow-hidden">
          <WhiteboardDrawingTool
            ref={drawingRef}
            ownerNodeId={nodeId}
            initialState={initialState}
            initialImage={initialImage}
            initialTool={initialTool}
            canvasImageItems={canvasImageItems}
            resultItems={resultItems}
            screenshotBusy={screenshotBusy}
            screenshotLabel={
              sourceKind === 'image'
                ? t('generationCommon.whiteboard.savePrimary')
                : t('generationCommon.whiteboard.screenshotAndCreateNode')
            }
            focusResultsOnScreenshot={sourceKind !== 'image'}
            onScreenshot={() => {
              void handleCreateScreenshotNode()
            }}
          />
        </div>
      </main>
    </div>
  )

  return typeof document === 'undefined' ? shell : createPortal(shell, document.body)
}

function getConnectedImageResults(
  nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
  nodeId: string,
  fallbackName: string,
): WhiteboardResultLibraryItem[] {
  const childNodeIds = new Set<string>()
  for (const edge of edges) {
    if (edge.source === nodeId) childNodeIds.add(edge.target)
  }
  return nodes.flatMap((node) => {
    if (!childNodeIds.has(node.id)) return []
    const item = makeImageResultLibraryItem(node, 'result', fallbackName)
    return item ? [item] : []
  })
}

function getAllCanvasImageResults(
  nodes: GenerationCanvasNode[],
  ownerNodeId: string,
  fallbackName: string,
): WhiteboardResultLibraryItem[] {
  return nodes.flatMap((node) => {
    if (node.id === ownerNodeId) return []
    const item = makeImageResultLibraryItem(node, 'canvas', fallbackName)
    return item ? [item] : []
  })
}

function makeImageResultLibraryItem(
  node: GenerationCanvasNode,
  source: 'canvas' | 'result',
  fallbackName: string,
): WhiteboardResultLibraryItem | null {
  if (node.result?.type !== 'image') return null
  const url = node.result.url || node.result.providerUrl || node.result.thumbnailUrl || ''
  if (!url) return null
  return {
    id: `${source}:${node.id}:${node.result.id || url}`,
    nodeId: node.id,
    name: node.title || fallbackName,
    url,
    width: readNumber(node.meta?.imageWidth),
    height: readNumber(node.meta?.imageHeight),
  }
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined
}
