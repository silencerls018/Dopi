import React from 'react'
import { createPortal } from 'react-dom'
import type { Editor } from '@tiptap/react'
import { exitSuggestion, SuggestionPluginKey } from '@tiptap/suggestion'
import { DotMatrixIcon } from '../../../ui/app-shell/DotMatrixIcon'
import { IconMinimize } from '../../../vendor/tablerIcons'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../utils/cn'
import PromptEditor from '../../assets/PromptEditor'
import { focusPromptOnOpen } from './focusPromptOnOpen'
import { NodePromptReferenceRail } from './NodePromptReferenceRail'
import { useBatchPlanPreviewStore } from '../components/batchPlanPreview'
import './expandedNodePromptEditor.css'
import type { MentionSuggestionItem } from '../../assets/AssetMentionSuggestionList'
import type { PromptMentionReference } from '../../assets/promptMentions'
import {
  MIN_FONT_SCALE, MAX_FONT_SCALE, REFERENCE_DOCK_ORDER, nextExpandedPromptReferenceDock,
  nextExpandedPromptFontScale, resizeExpandedPrompt,
  expandedPromptSize, type ExpandedPromptSize, type ExpandedPromptReferenceDock,
} from './expandedPromptLayout'

// v2：尺寸会随正文体量和字号自适应；不继承 v1 的固定尺寸，避免旧值长期压住自动放大。
const EXPANDED_PROMPT_SIZE_STORAGE_KEY = 'oxlyc.expandedPrompt.size.v2'
const EXPANDED_PROMPT_FONT_SCALE_STORAGE_KEY = 'oxlyc.expandedPrompt.fontScale.v1'
const EXPANDED_PROMPT_REFERENCE_DOCK_STORAGE_KEY = 'oxlyc.expandedPrompt.referenceDock.v1'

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

type Props = {
  nodeId: string
  controls: React.ReactNode
  dismissQuote?: () => void
  renderReferences: (onInsertMention: (url: string) => void, browseAllRequest: number) => React.ReactNode
  host: HTMLElement
  value: string
  placeholder: string
  editable: boolean
  mentionCandidates: PromptMentionReference[]
  mentionSearch?: (query: string, insideAssetSection?: boolean) => MentionSuggestionItem[]
  onMentionSelect?: (item: MentionSuggestionItem) => PromptMentionReference | null
  onChange: (next: string) => void
  onBlur: () => void
  onClose: () => void
  onBrowseAssets?: () => void
  onSaveSelectedText?: (text: string) => void
}

export function ExpandedNodePromptEditor({
  nodeId,
  controls,
  dismissQuote,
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
      if (event.isComposing) return
      if (event.target instanceof Element && event.target.closest('.workbench-generation__ai, dialog:modal')) return
      // Menus render in body portals. The trigger stays inside this editor.
      if (event.defaultPrevented || document.querySelector('[data-asset-picker-popover], [data-asset-browser-dialog], [data-confirm-dialog], dialog:modal')) return
      if (dialogRef.current?.querySelector('[data-expanded-composer-controls] :is([aria-expanded="true"], [data-expanded])')) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (host.closest('.generation-canvas-v2__main')?.querySelector('[data-batch-plan-overlay]')) {
        useBatchPlanPreviewStore.getState().cancel()
        return
      }
      if (dismissQuote) {
        dismissQuote()
        return
      }
      // 捕获阶段先关闭当前编辑器的 @ 候选，不能连同放大编辑框一起关闭。
      if (editor && !editor.isDestroyed && SuggestionPluginKey.getState(editor.state)?.active) {
        exitSuggestion(editor.view)
        return
      }
      onClose()
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [editor, host, dismissQuote, onClose])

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
  const tileSize = `min(${referenceTileSize}, ${horizontalReferenceDock ? '38cqh' : '30cqw'})`
  const referenceRailThickness = `calc(${tileSize} + 1rem)`
  const cycleReferenceDock = React.useCallback((): void => {
    setReferenceDock((current) => {
      const next = nextExpandedPromptReferenceDock(current)
      saveReferenceDock(next)
      return next
    })
  }, [])
  const handleEditorReady = React.useCallback((editor: Editor): void => {
    setEditor(editor)
    focusPromptOnOpen(editor)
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
      data-expanded-prompt-node-id={nodeId}
      data-canvas-wheel-lock="true"
      data-canvas-pointer-lock="true"
      data-canvas-keyboard-lock="true"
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
          'expanded-prompt relative flex min-h-0 flex-col overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg',
          !isResizing && 'transition-[width,height] duration-[var(--oxlyc-transition-fast)]',
        )}
        style={{ width: size.width, height: size.height, maxWidth: '85%', maxHeight: '85%' }}
      >
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-oxlyc-line-soft px-5">
          <span className="text-body-sm font-semibold text-oxlyc-ink">{t('generationCommon.composer.prompt')}</span>
          <div className="expanded-prompt__header-tools">
            <span className="mr-1 border-r border-oxlyc-line pr-3 text-micro text-oxlyc-ink-40">
              <span className="expanded-prompt__escape">{t('generationCommon.composer.escapeToRestore')} · </span>
              {Math.round(fontScale * 100)}%
            </span>
            <button
              type="button"
              aria-label={t('generationCommon.composer.switchReferenceRailPosition')}
              title={t('generationCommon.composer.switchReferenceRailPosition')}
              data-reference-dock-button="true"
              onClick={cycleReferenceDock}
            >
              <DotMatrixIcon name="transform" size={18} />
            </button>
            <button
              type="button"
              aria-label={t('generationCommon.composer.restorePromptSize')}
              title={t('generationCommon.composer.restorePromptSize')}
              onClick={onClose}
            >
              <IconMinimize size={18} stroke={1.7} aria-hidden="true" />
            </button>
          </div>
        </header>
        <div
          className={cn(
            'expanded-prompt__body flex min-h-0 flex-1',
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
              style={{
                [horizontalReferenceDock ? 'height' : 'width']: referenceRailThickness,
                '--expanded-reference-tile-size': tileSize,
              } as React.CSSProperties}
              aria-label={t('generationCommon.parameters.referencesAria')}
            >
              <NodePromptReferenceRail orientation={horizontalReferenceDock ? 'horizontal' : 'vertical'} expanded>
                {renderReferences(insertReference, browseAllRequest)}
              </NodePromptReferenceRail>
            </aside>
          ) : null}
          <div
            data-canvas-text-scroll="true"
            className="min-h-0 min-w-0 flex-1 overflow-y-auto"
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
        <footer className="expanded-prompt__footer">{controls}</footer>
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
