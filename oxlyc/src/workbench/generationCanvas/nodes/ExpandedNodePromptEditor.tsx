import React from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/react'
import { exitSuggestion, SuggestionPluginKey } from '@tiptap/suggestion'
import { IconLayoutBoard, IconMinimize, IconRefresh } from '../../../vendor/tablerIcons'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import PromptEditor from '../../assets/PromptEditor'
import { NodePromptReferenceRail } from './NodePromptReferenceRail'
import type { MentionSuggestionItem } from '../../assets/AssetMentionSuggestionList'
import type { PromptMentionReference } from '../../assets/promptMentions'

const CANVAS_USAGE_RATIO = 0.85
const MIN_EDITOR_WIDTH = 480
const MIN_EDITOR_HEIGHT = 260
const MIN_FONT_SCALE = 0.75
const MAX_FONT_SCALE = 2
const FONT_SCALE_STEP = 0.1
// v2：尺寸会随正文体量和字号自适应；不继承 v1 的固定尺寸，避免旧值长期压住自动放大。
const EXPANDED_PROMPT_SIZE_STORAGE_KEY = 'oxlyc.expandedPrompt.size.v2'
const EXPANDED_PROMPT_FONT_SCALE_STORAGE_KEY = 'oxlyc.expandedPrompt.fontScale.v1'
const EXPANDED_PROMPT_REFERENCE_DOCK_STORAGE_KEY = 'oxlyc.expandedPrompt.referenceDock.v1'

export type ExpandedPromptReferenceDock = 'left' | 'bottom' | 'right' | 'top'
const REFERENCE_DOCK_ORDER: readonly ExpandedPromptReferenceDock[] = ['left', 'bottom', 'right', 'top']

type ResizeCorner = 'nw' | 'ne' | 'sw' | 'se'

const RESIZE_CORNERS: ReadonlyArray<{
  corner: ResizeCorner
  buttonClass: string
  markClass: string
}> = [
  { corner: 'nw', buttonClass: 'left-0 top-0 cursor-nwse-resize', markClass: 'left-1 top-1 border-l-2 border-t-2' },
  { corner: 'ne', buttonClass: 'right-0 top-0 cursor-nesw-resize', markClass: 'right-1 top-1 border-r-2 border-t-2' },
  { corner: 'sw', buttonClass: 'bottom-0 left-0 cursor-nesw-resize', markClass: 'bottom-1 left-1 border-b-2 border-l-2' },
  { corner: 'se', buttonClass: 'bottom-0 right-0 cursor-nwse-resize', markClass: 'bottom-1 right-1 border-b-2 border-r-2' },
]

export type ExpandedPromptSize = { width: number; height: number }

function readSavedExpandedPromptSize(): ExpandedPromptSize | null {
  if (typeof window === 'undefined') return null
  try {
    const parsed = JSON.parse(window.localStorage.getItem(EXPANDED_PROMPT_SIZE_STORAGE_KEY) || '') as Partial<ExpandedPromptSize>
    return Number.isFinite(parsed.width) && Number(parsed.width) > 0 && Number.isFinite(parsed.height) && Number(parsed.height) > 0
      ? { width: Number(parsed.width), height: Number(parsed.height) }
      : null
  } catch {
    return null
  }
}

function saveExpandedPromptSize(size: ExpandedPromptSize): void {
  try {
    window.localStorage.setItem(EXPANDED_PROMPT_SIZE_STORAGE_KEY, JSON.stringify(size))
  } catch {
    // localStorage 不可用时只保留本次打开期间的尺寸，不阻断编辑。
  }
}

function readSavedExpandedPromptFontScale(): number {
  if (typeof window === 'undefined') return 1
  try {
    const saved = Number(window.localStorage.getItem(EXPANDED_PROMPT_FONT_SCALE_STORAGE_KEY))
    if (!Number.isFinite(saved) || saved < MIN_FONT_SCALE || saved > MAX_FONT_SCALE) return 1
    return Math.round(saved * 100) / 100
  } catch {
    return 1
  }
}

function saveExpandedPromptFontScale(scale: number): void {
  try {
    window.localStorage.setItem(EXPANDED_PROMPT_FONT_SCALE_STORAGE_KEY, String(scale))
  } catch {
    // localStorage 不可用时只保留本次打开期间的字号，不阻断编辑。
  }
}

function readSavedReferenceDock(): ExpandedPromptReferenceDock {
  if (typeof window === 'undefined') return 'left'
  try {
    const saved = window.localStorage.getItem(EXPANDED_PROMPT_REFERENCE_DOCK_STORAGE_KEY)
    return REFERENCE_DOCK_ORDER.includes(saved as ExpandedPromptReferenceDock)
      ? saved as ExpandedPromptReferenceDock
      : 'left'
  } catch {
    return 'left'
  }
}

function saveReferenceDock(dock: ExpandedPromptReferenceDock): void {
  try {
    window.localStorage.setItem(EXPANDED_PROMPT_REFERENCE_DOCK_STORAGE_KEY, dock)
  } catch {
    // localStorage 不可用时只保留本次打开期间的位置，不阻断编辑。
  }
}

export function nextExpandedPromptReferenceDock(current: ExpandedPromptReferenceDock): ExpandedPromptReferenceDock {
  return REFERENCE_DOCK_ORDER[(REFERENCE_DOCK_ORDER.indexOf(current) + 1) % REFERENCE_DOCK_ORDER.length]
}

export function nextExpandedPromptFontScale(current: number, wheelDeltaY: number): number {
  if (wheelDeltaY === 0) return current
  const next = current + (wheelDeltaY < 0 ? FONT_SCALE_STEP : -FONT_SCALE_STEP)
  return Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, Math.round(next * 100) / 100))
}

export function expandedPromptHorizontalWheelDelta(deltaX: number, deltaY: number): number {
  return Math.abs(deltaY) > Math.abs(deltaX) ? deltaY : 0
}

export function resizeExpandedPrompt(
  start: ExpandedPromptSize,
  deltaX: number,
  deltaY: number,
  canvasWidth: number,
  canvasHeight: number,
): ExpandedPromptSize {
  const maxWidth = Math.max(1, Math.floor(canvasWidth * CANVAS_USAGE_RATIO))
  const maxHeight = Math.max(1, Math.floor(canvasHeight * CANVAS_USAGE_RATIO))
  const minWidth = Math.min(MIN_EDITOR_WIDTH, maxWidth)
  const minHeight = Math.min(MIN_EDITOR_HEIGHT, maxHeight)
  return {
    width: Math.round(Math.min(maxWidth, Math.max(minWidth, start.width + deltaX))),
    height: Math.round(Math.min(maxHeight, Math.max(minHeight, start.height + deltaY))),
  }
}

/**
 * 根据提示词体量估算舒适编辑尺寸。尺寸只会随内容增长，并始终被画布宽高的 85% 截住。
 * 中文按单字符估算；换行会显式增加高度，英文长句则按可用宽度估算折行。
 */
export function expandedPromptSize(
  prompt: string,
  canvasWidth: number,
  canvasHeight: number,
): ExpandedPromptSize {
  const maxWidth = Math.max(1, Math.floor(canvasWidth * CANVAS_USAGE_RATIO))
  const maxHeight = Math.max(1, Math.floor(canvasHeight * CANVAS_USAGE_RATIO))
  const minWidth = Math.min(MIN_EDITOR_WIDTH, maxWidth)
  const minHeight = Math.min(MIN_EDITOR_HEIGHT, maxHeight)
  const contentLength = Array.from(prompt).length
  // 长提示词不再被旧的 840px 隐形上限卡住；窗口尺寸与字号缩放保持独立。
  const width = Math.min(maxWidth, Math.round(minWidth + Math.sqrt(contentLength) * 24))
  const estimatedCharactersPerLine = Math.max(18, Math.floor((width - 56) / 14))
  const visualLines = Math.max(
    1,
    prompt.split('\n').reduce((total, line) => total + Math.max(1, Math.ceil(Array.from(line).length / estimatedCharactersPerLine)), 0),
  )
  const height = Math.min(maxHeight, Math.round(Math.max(minHeight, 112 + visualLines * 27)))
  return { width, height }
}

type Props = {
  renderReferences: (onInsertMention: (url: string) => void, browseAllRequest: number) => React.ReactNode
  host: HTMLElement
  value: string
  placeholder: string
  editable: boolean
  mentionCandidates: PromptMentionReference[]
  mentionSearch?: (query: string) => MentionSuggestionItem[]
  onMentionSelect?: (item: MentionSuggestionItem) => PromptMentionReference | null
  onChange: (next: string) => void
  onBlur: () => void
  onClose: () => void
  onBrowseAssets?: () => void
  onSaveSelectedText?: (text: string) => void
}

export function ExpandedNodePromptEditor({
  host,
  renderReferences,
  value,
  placeholder,
  editable,
  mentionCandidates,
  mentionSearch,
  onMentionSelect,
  onChange,
  onBlur,
  onClose,
  onBrowseAssets,
  onSaveSelectedText,
}: Props): React.ReactPortal {
  const { t } = useTranslation()
  const [canvasSize, setCanvasSize] = React.useState(() => ({ width: host.clientWidth, height: host.clientHeight }))
  const [browseAllRequest, setBrowseAllRequest] = React.useState(0)
  const [editor, setEditor] = React.useState<Editor | null>(null)
  const [customSize, setCustomSize] = React.useState<ExpandedPromptSize | null>(() => readSavedExpandedPromptSize())
  const [fontScale, setFontScale] = React.useState(() => readSavedExpandedPromptFontScale())
  const [referenceDock, setReferenceDock] = React.useState<ExpandedPromptReferenceDock>(() => readSavedReferenceDock())
  const [isResizing, setIsResizing] = React.useState(false)
  const dialogRef = React.useRef<HTMLDivElement | null>(null)
  const resizeRef = React.useRef<{
    pointerId: number
    clientX: number
    clientY: number
    size: ExpandedPromptSize
    corner: ResizeCorner
    latestSize: ExpandedPromptSize
  } | null>(null)

  React.useLayoutEffect(() => {
    const viewport = dialogRef.current
    if (!viewport) return
    const update = (): void => setCanvasSize({ width: viewport.clientWidth, height: viewport.clientHeight })
    const observer = new ResizeObserver(update)
    observer.observe(viewport)
    update()
    return () => observer.disconnect()
  }, [host])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      if (event.target instanceof Element && event.target.closest('.workbench-generation__ai, dialog:modal')) return
      // Let the frontmost asset picker consume Escape before closing this editor.
      if (document.querySelector('[data-asset-picker-popover], [data-asset-browser-dialog]')) return
      event.preventDefault()
      event.stopPropagation()
      // 捕获阶段先关闭当前编辑器的 @ 候选，不能连同放大编辑框一起关闭。
      if (editor && !editor.isDestroyed && SuggestionPluginKey.getState(editor.state)?.active) {
        exitSuggestion(editor.view)
        return
      }
      if (event.repeat) return
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [editor, onClose])

  React.useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return undefined
    const handleWheel = (event: WheelEvent): void => {
      // 放大编辑器是独立滚动域：素材栏/正文即使滚到边界，也不能让背后的无限画布移动。
      event.stopPropagation()
      if (!event.ctrlKey) return
      event.preventDefault()
      setFontScale((current) => {
        const next = nextExpandedPromptFontScale(current, event.deltaY)
        saveExpandedPromptFontScale(next)
        return next
      })
    }
    dialog.addEventListener('wheel', handleWheel, { passive: false })
    return () => dialog.removeEventListener('wheel', handleWheel)
  }, [])

  const automaticSize = expandedPromptSize(value, canvasSize.width, canvasSize.height)
  const size = customSize
    ? resizeExpandedPrompt(customSize, 0, 0, canvasSize.width, canvasSize.height)
    : automaticSize
  const horizontalReferenceDock = referenceDock === 'top' || referenceDock === 'bottom'
  const referenceTileSize = `${5 * fontScale}rem`
  const referenceRailThickness = `calc(${referenceTileSize} + 1rem)`
  const cycleReferenceDock = React.useCallback((): void => {
    setReferenceDock((current) => {
      const next = nextExpandedPromptReferenceDock(current)
      saveReferenceDock(next)
      return next
    })
  }, [])
  const handleEditorReady = React.useCallback((editor: Editor): void => {
    setEditor(editor)
    window.requestAnimationFrame(() => {
      if (!editor.isDestroyed) editor.commands.focus('end')
    })
  }, [])
  const insertReference = React.useCallback((url: string): void => {
    if (!editable || !editor || editor.isDestroyed) return
    const reference = mentionCandidates.find(item => item.url === url)
    // 编号与措辞都取自真相源（mentionCandidates）——点面板①插出来的 chip 必须就是「图1」。
    editor.commands.insertAssetMention(url, reference?.index, reference?.kind, reference?.label)
  }, [editable, editor, mentionCandidates])
  const handleResizePointerDown = React.useCallback((event: React.PointerEvent<HTMLButtonElement>, corner: ResizeCorner): void => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    resizeRef.current = {
      pointerId: event.pointerId,
      clientX: event.clientX,
      clientY: event.clientY,
      size,
      corner,
      latestSize: size,
    }
    setCustomSize(size)
    setIsResizing(true)
  }, [size])
  const handleResizePointerMove = React.useCallback((event: React.PointerEvent<HTMLButtonElement>): void => {
    const start = resizeRef.current
    if (!start || start.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    const rawDeltaX = event.clientX - start.clientX
    const rawDeltaY = event.clientY - start.clientY
    const next = resizeExpandedPrompt(
      start.size,
      start.corner.endsWith('e') ? rawDeltaX : -rawDeltaX,
      start.corner.startsWith('s') ? rawDeltaY : -rawDeltaY,
      canvasSize.width,
      canvasSize.height,
    )
    start.latestSize = next
    setCustomSize(next)
  }, [canvasSize.height, canvasSize.width])
  const finishResize = React.useCallback((event: React.PointerEvent<HTMLButtonElement>): void => {
    const start = resizeRef.current
    if (!start || start.pointerId !== event.pointerId) return
    saveExpandedPromptSize(start.latestSize)
    resizeRef.current = null
    setIsResizing(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }, [])

  return createPortal(
    <div
      ref={dialogRef}
      className="absolute inset-0 z-[40] flex select-text items-center justify-center bg-oxlyc-ink/25"
      data-expanded-node-prompt="true"
      data-canvas-wheel-lock="true"
      data-canvas-pointer-lock="true"
      role="dialog"
      aria-label={t('generationCommon.composer.expandedPromptDialog')}
      onPointerDown={(event) => {
        event.stopPropagation()
        // 只点中组件外的画布遮罩才恢复；面板内部的编辑、选字和按钮操作不能误触关闭。
        if (event.target === event.currentTarget && event.button === 0) onClose()
      }}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <section
        className={cn(
          'relative flex min-h-0 flex-col overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg',
          !isResizing && 'transition-[width,height] duration-[var(--oxlyc-transition-fast)]',
        )}
        style={{ width: size.width, height: size.height, maxWidth: '85%', maxHeight: '85%' }}
      >
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-oxlyc-line-soft px-4">
          <span className="text-body-sm font-semibold text-oxlyc-ink">{t('generationCommon.composer.prompt')}</span>
          <div className="flex items-center gap-1">
            <button
              type="button"
              className="group relative inline-grid h-8 w-8 place-items-center rounded-oxlyc-sm border border-oxlyc-line-soft bg-oxlyc-ink-05 text-oxlyc-ink-60 hover:border-oxlyc-accent hover:text-oxlyc-ink"
              aria-label={t('generationCommon.composer.switchReferenceRailPosition')}
              title={t('generationCommon.composer.switchReferenceRailPosition')}
              data-reference-dock-button="true"
              onClick={cycleReferenceDock}
            >
              <IconLayoutBoard size={17} stroke={1.6} aria-hidden="true" />
              <span className="absolute bottom-0.5 right-0.5 inline-grid h-3 w-3 place-items-center rounded-full bg-oxlyc-accent text-oxlyc-paper">
                <IconRefresh size={8} stroke={2.2} aria-hidden="true" />
              </span>
            </button>
            <button
              type="button"
              className="inline-grid h-8 w-8 place-items-center rounded-oxlyc-sm border-0 bg-transparent text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink"
              aria-label={t('generationCommon.composer.restorePromptSize')}
              title={t('generationCommon.composer.restorePromptSize')}
              onClick={onClose}
            >
              <IconMinimize size={17} stroke={1.7} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div
          className={cn(
            'flex min-h-0 flex-1',
            referenceDock === 'left' && 'flex-row',
            referenceDock === 'right' && 'flex-row-reverse',
            referenceDock === 'top' && 'flex-col',
            referenceDock === 'bottom' && 'flex-col-reverse',
          )}
          data-reference-dock={referenceDock}
        >
          {editable || mentionCandidates.length > 0 ? (
            <aside
              className={cn(
                'flex shrink-0 gap-2 bg-oxlyc-bg/45 p-2 transition-[width,height] duration-[var(--oxlyc-transition-fast)]',
                horizontalReferenceDock ? 'min-w-0 flex-row' : 'min-h-0 flex-col',
                referenceDock === 'left' && 'border-r border-oxlyc-line-soft',
                referenceDock === 'right' && 'border-l border-oxlyc-line-soft',
                referenceDock === 'top' && 'border-b border-oxlyc-line-soft',
                referenceDock === 'bottom' && 'border-t border-oxlyc-line-soft',
              )}
              style={{ ...(horizontalReferenceDock ? { height: referenceRailThickness } : { width: referenceRailThickness }), '--expanded-reference-tile-size': referenceTileSize } as React.CSSProperties & { '--expanded-reference-tile-size': string }}
              aria-label={t('generationCommon.parameters.referencesAria')}
            >
              <NodePromptReferenceRail orientation={horizontalReferenceDock ? 'horizontal' : 'vertical'} expanded>
                {renderReferences(insertReference, browseAllRequest)}
              </NodePromptReferenceRail>
            </aside>
          ) : null}
          <div
            data-canvas-text-scroll="true"
            className="min-h-0 flex-1 overflow-y-auto"
            style={{ cursor: editable ? 'text' : 'default', fontSize: 'var(--tc-font-size-body-sm)' }}
            onDoubleClickCapture={(event) => {
              if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return
              event.preventDefault()
              event.stopPropagation()
              onClose()
            }}
            onContextMenu={(event) => {
              // 正文区任何位置（包括编辑器四周空白）都属于文本操作域，不能漏给背后的画布右键。
              event.preventDefault()
              event.stopPropagation()
              const target = event.target
              if (target instanceof Element && target.closest('.ProseMirror')) return
              const editableRoot = event.currentTarget.querySelector<HTMLElement>('.ProseMirror')
              editableRoot?.dispatchEvent(new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: event.clientX,
                clientY: event.clientY,
                button: 2,
              }))
            }}
          >
            <PromptEditor
              className="h-full p-4 [&_.ProseMirror]:min-h-full"
              style={{ fontSize: `${Math.round(fontScale * 100)}%` }}
              value={value}
              placeholder={placeholder}
              editable={editable}
              onChange={onChange}
              onBlur={onBlur}
              onReady={handleEditorReady}
              mentionCandidates={mentionCandidates}
              mentionSearch={mentionSearch}
              onMentionSelect={onMentionSelect}
              onBrowseAssets={onBrowseAssets ? () => setBrowseAllRequest(current => current + 1) : undefined}
              onSaveSelectedText={onSaveSelectedText}
            />
          </div>
        </div>
        <footer className="shrink-0 px-4 pb-3 text-right text-micro text-oxlyc-ink-40">
          {t('generationCommon.composer.escapeToRestore')} · {Math.round(fontScale * 100)}%
        </footer>
        {RESIZE_CORNERS.map(({ corner, buttonClass, markClass }) => (
          <button
            key={corner}
            type="button"
            data-resize-corner={corner}
            className={cn(
              'absolute z-[2] h-5 w-5 bg-transparent p-0 text-oxlyc-ink-40 hover:text-oxlyc-accent',
              buttonClass,
            )}
            aria-label={t('generationCommon.composer.resizeExpandedPrompt')}
            title={t('generationCommon.composer.resizeExpandedPrompt')}
            onPointerDown={(event) => handleResizePointerDown(event, corner)}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
          >
            <span className={cn('absolute block h-2.5 w-2.5 border-current', markClass)} aria-hidden="true" />
          </button>
        ))}
      </section>
    </div>,
    host,
  )
}
