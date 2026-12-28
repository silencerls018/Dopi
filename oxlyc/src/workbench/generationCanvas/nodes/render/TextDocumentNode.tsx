/**
 * TextDocumentNode — `text`-kind 节点的可编辑 body（C5）。
 *
 * - **拖动 vs 编辑**：画布态正文只负责预览，标题栏和正文都可拖动；双击正文后进入放大编辑态。
 * - **键盘**：正文 stopPropagation keydown/keyup，让文字编辑键始终由输入框处理。
 * - **持久化**：实时写 store（persist:false），失焦、退出或改写完成时提交。
 * - **格式条（P2）**：放大编辑时置于顶栏中央，不依赖选区；与创作区共用
 *   buildRichTextActions（一份定义两个壳）。
 *
 * 复用唯一真相源 useOxlycRichTextEditor。本组件只渲染 body，节点选中/拖动/缩放由 BaseGenerationNode 提供。
 */
import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { EditorContent, useEditorState, type Editor, type JSONContent } from '@tiptap/react'
import { cn } from '../../../../utils/cn'
import type { GenerationCanvasNode, TiptapDocJson } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useOxlycRichTextEditor } from '../../../common/useOxlycRichTextEditor'
import { buildRichTextActions } from '../../../common/richTextActions'
import { useVideoPromptSectionRules } from '../../../common/videoPromptSectionPreference'
import { useMarkdownDocumentFooter } from './useMarkdownDocumentFooter'
import { plainDocumentPreview } from './plainDocumentPreview'
import './textDocumentNode.css'

const EMPTY_DOC: JSONContent = { type: 'doc', content: [] }
const MIN_DOCUMENT_FONT_SCALE = 0.75
const MAX_DOCUMENT_FONT_SCALE = 2.5
const DOCUMENT_FONT_SCALE_STEP = 0.1
type Props = {
  node: GenerationCanvasNode
}

/** 文档是否为空（无内容，或只有一个空段落）——用于显示占位提示。 */
function isDocEmpty(doc?: TiptapDocJson): boolean {
  const content = doc?.content
  if (!content || content.length === 0) return true
  return content.every((entry) => {
    const block = entry as { type?: string; content?: unknown[] }
    return block.type === 'paragraph' && (!block.content || block.content.length === 0)
  })
}

type ShellProps = Props & {
  expanded: boolean
  setExpanded: (open: boolean) => void
  fontScale: number
  setFontScale: React.Dispatch<React.SetStateAction<number>>
  editor?: Editor | null
  isFocused?: boolean
  paragraphs?: string[]
  footer?: React.ReactNode
  onBlur?: () => void
}

function TextDocumentNodeImpl({ node }: Props): React.JSX.Element {
  // Once opened, retain the selection, history and outstanding rewrite target
  // across collapses. Never mount an editor just to display an ordinary note.
  const [mode, setMode] = React.useState<'preview' | 'editing' | 'closed'>('preview')
  const setExpanded = React.useCallback((open: boolean) => setMode(open ? 'editing' : 'closed'), [])
  const [fontScale, setFontScale] = React.useState(1)
  const rules = useVideoPromptSectionRules()
  const isLinkedMarkdown = Array.isArray(node.meta?.markdownPromptOptions) || /\.md$/i.test(node.title || '')
  const paragraphs = React.useMemo(() => (
    mode === 'preview' && !isLinkedMarkdown && !node.meta?.textGenSelection && !node.meta?.textPendingSelectionApply
      ? plainDocumentPreview(node.contentJson, rules) : null
  ), [mode, isLinkedMarkdown, node.contentJson, node.meta?.textGenSelection, node.meta?.textPendingSelectionApply, rules])
  const props = { node, expanded: mode === 'editing', setExpanded, fontScale, setFontScale }
  return paragraphs
    ? <DocumentShell {...props} paragraphs={paragraphs} />
    : <DocumentSession {...props} isLinkedMarkdown={isLinkedMarkdown} />
}

function DocumentSession({ isLinkedMarkdown, ...props }: ShellProps & { isLinkedMarkdown: boolean }): React.JSX.Element {
  const { node, expanded, setExpanded } = props
  const { t } = useTranslation()
  const { updateNode } = useGenerationCanvasStore.getState()
  const content = React.useMemo<JSONContent>(() => (node.contentJson ?? EMPTY_DOC) as JSONContent, [node.contentJson])
  const dirty = React.useRef(false)
  const commitEdits = React.useCallback(() => {
    if (!dirty.current) return
    dirty.current = false
    useGenerationCanvasStore.getState().commitPersistedChange()
  }, [])
  const changeExpanded = React.useCallback((open: boolean) => {
    // Escape removes the focused portal before React can receive a blur event.
    if (!open) commitEdits()
    setExpanded(open)
  }, [commitEdits, setExpanded])

  const handleChange = React.useCallback(
    (json: JSONContent) => {
      dirty.current = true
      updateNode(node.id, { contentJson: json as unknown as TiptapDocJson }, { persist: false })
    },
    [node.id, updateNode],
  )

  // 把最新选区文本存进 meta（persist:false），供「改写」生成时拼 prompt 用。去重避免抖动。
  const handleSelectionChange = React.useCallback(
    (text: string) => {
      const store = useGenerationCanvasStore.getState()
      const current = store.nodes.find((candidate) => candidate.id === node.id)
      if ((current?.meta?.textGenSelection ?? '') === text) return
      store.updateNode(node.id, { meta: { ...(current?.meta || {}), textGenSelection: text } }, { persist: false })
    },
    [node.id],
  )

  const { editor, tools } = useOxlycRichTextEditor({
    content,
    placeholder: t('generationCommon.textDocument.placeholder'),
    editable: expanded,
    highlightVideoPromptHeadings: true,
    onChange: handleChange,
    onSelectionChange: handleSelectionChange,
  })

  React.useEffect(() => {
    if (!expanded || !editor || editor.isDestroyed) return undefined
    const frame = window.requestAnimationFrame(() => editor.commands.focus())
    return () => window.cancelAnimationFrame(frame)
  }, [editor, expanded])

  // 编辑（聚焦）时才显示格式条。订阅 editor.isFocused（含 active/can 变化驱动按钮态刷新）。
  const editorUi = useEditorState({
    editor,
    selector: ({ editor: current, transactionNumber }) => ({
      focused: Boolean(current?.isFocused), version: current?.isFocused ? transactionNumber : 0,
    }),
  })
  const isFocused = editorUi?.focused ?? false

  // 「改写」落地：textActions 拿不到 ProseMirror 选区位置，只打了 textPendingSelectionApply 标记；
  // 这里在节点编辑器里 replaceSelection 替换当前选区。seed=挂载时已有 result.id，避免项目加载时重放。
  const lastAppliedResultIdRef = React.useRef<string | null>(node.result?.id ?? null)
  const resultId = node.result?.id
  const pendingApplyId = node.meta?.textPendingSelectionApply
  React.useEffect(() => {
    if (!resultId || pendingApplyId !== resultId) return
    if (lastAppliedResultIdRef.current === resultId) return
    lastAppliedResultIdRef.current = resultId
    const text = (node.result?.text || '').trim()
    if (text) tools.replaceSelection(text)
    const store = useGenerationCanvasStore.getState()
    const current = store.nodes.find((candidate) => candidate.id === node.id)
    store.updateNode(
      node.id,
      { meta: { ...(current?.meta || {}), textPendingSelectionApply: null } },
      { persist: false },
    )
    commitEdits()
  }, [resultId, pendingApplyId, node.id, node.result?.text, tools, commitEdits])

  const Shell = isLinkedMarkdown ? MarkdownShell : DocumentShell
  return <Shell {...props} editor={editor} isFocused={isFocused} onBlur={commitEdits} setExpanded={changeExpanded} />
}

function MarkdownShell(props: ShellProps) {
  const footer = useMarkdownDocumentFooter(props.node, props.setExpanded)
  return <DocumentShell {...props} footer={footer} />
}

function DocumentShell({ node, expanded, setExpanded, fontScale, setFontScale, editor, isFocused, paragraphs, footer, onBlur }: ShellProps) {
  const { t } = useTranslation()
  const documentScrollRef = React.useRef<HTMLElement | null>(null)
  const showPlaceholder = isDocEmpty(node.contentJson)
  const actions = expanded && isFocused && editor ? buildRichTextActions(editor) : []

  React.useEffect(() => {
    if (!expanded) return undefined
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setExpanded(false)
    }
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [expanded, setExpanded])

  React.useEffect(() => {
    const scroll = documentScrollRef.current
    if (!scroll) return undefined
    const handleWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) return
      event.preventDefault()
      event.stopPropagation()
      if (event.deltaY === 0) return
      setFontScale((current) => {
        const next = current + (event.deltaY < 0 ? DOCUMENT_FONT_SCALE_STEP : -DOCUMENT_FONT_SCALE_STEP)
        return Math.min(MAX_DOCUMENT_FONT_SCALE, Math.max(MIN_DOCUMENT_FONT_SCALE, Math.round(next * 100) / 100))
      })
    }
    scroll.addEventListener('wheel', handleWheel, { passive: false })
    return () => scroll.removeEventListener('wheel', handleWheel)
  }, [expanded, setFontScale])

  const handleDocumentDoubleClick = React.useCallback((event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setExpanded(true)
  }, [setExpanded])

  const handleExpandedDoubleClick = React.useCallback((event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setExpanded(false)
  }, [setExpanded])

  const renderDocumentShell = (isExpanded: boolean): React.JSX.Element => (
    <div
      className={cn(
        'canvas-text-document relative flex min-w-0 flex-col overflow-hidden rounded-oxlyc bg-oxlyc-paper shadow-oxlyc-md ring-1 ring-inset ring-oxlyc-line',
        isExpanded ? 'h-[calc(100vh-32px)] w-[calc(100vw-32px)]' : 'h-full w-full',
      )}
    >
      {/* 放大窗口距屏幕边缘仅 16px，格式条必须留在窗口内。 */}
      {editor && isExpanded && isFocused ? (
        <div
          role="toolbar"
          aria-label={t('generationCommon.textDocument.formattingAria')}
          onPointerDown={(event) => event.stopPropagation()}
          className={cn(
            'absolute left-1/2 top-1 z-[9] max-w-full -translate-x-1/2 overflow-x-auto',
            'flex items-center gap-0.5 rounded-full border border-oxlyc-line bg-oxlyc-paper px-1.5 py-1 shadow-oxlyc-lg',
          )}
        >
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              title={action.label}
              aria-label={action.label}
              aria-pressed={action.active ? true : undefined}
              disabled={action.disabled}
              data-active={action.active ? 'true' : 'false'}
              onMouseDown={(event) => event.preventDefault()}
              onClick={action.onClick}
              className={cn(
                'inline-grid h-7 w-7 place-items-center rounded-oxlyc-sm',
                'text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink',
                'data-[active=true]:bg-oxlyc-accent-soft data-[active=true]:text-oxlyc-accent',
                'disabled:cursor-not-allowed disabled:text-oxlyc-ink-30',
              )}
            >
              {action.icon}
            </button>
          ))}
        </div>
      ) : null}

      <header
        className={cn(
          'shrink-0 flex items-center gap-1 px-2 text-micro font-medium tracking-[0.04em]',
          'border-b border-oxlyc-line-soft text-oxlyc-ink-40',
          isExpanded ? 'h-12 cursor-default' : 'h-7 cursor-grab select-none',
        )}
        aria-label={t('generationCommon.textDocument.dragAria')}
      >
        {t('generationCommon.textDocument.label')}
      </header>

      <section
        ref={documentScrollRef}
        data-canvas-text-scroll="true"
        data-markdown-document-surface={isExpanded ? 'editor' : 'preview'}
        aria-label={isExpanded ? undefined : t('generationCommon.textDocument.doubleClickToEdit')}
        className={cn(
          'relative flex-1 min-h-0 overflow-auto',
          isExpanded
            ? 'cursor-text select-text touch-auto'
            : 'cursor-grab select-none touch-none active:cursor-grabbing text-micro',
          '[&_.ProseMirror]:outline-none [&_.ProseMirror:focus]:outline-none [&_.ProseMirror:focus-visible]:outline-none',
        )}
        style={{ '--workbench-editor-font-scale': fontScale } as React.CSSProperties}
        onDoubleClickCapture={isExpanded ? handleExpandedDoubleClick : handleDocumentDoubleClick}
        onKeyDown={(event) => event.stopPropagation()}
        onKeyUp={(event) => event.stopPropagation()}
        onBlur={onBlur}
      >
        {showPlaceholder ? (
          <span className="pointer-events-none absolute left-8 top-6 text-title leading-relaxed text-oxlyc-ink-40">
            {t('generationCommon.textDocument.placeholder')}
          </span>
        ) : null}
        {paragraphs ? (
          <div data-canvas-text-scroll="true" className="pointer-events-none workbench-editor__content" data-text-preview="plain">
            {paragraphs.map((text, index) => <p key={index}>{text || <br />}</p>)}
          </div>
        ) : (
          <EditorContent
            editor={editor ?? null}
            data-canvas-text-scroll="true"
            className={isExpanded ? undefined : 'pointer-events-none'}
          />
        )}
      </section>
      {footer}
    </div>
  )

  return (
    <>
      {!expanded ? renderDocumentShell(false) : null}
      {expanded && typeof document !== 'undefined'
        ? createPortal(
            <div
              className="fixed inset-0 z-[100] flex items-center justify-center bg-oxlyc-ink/35"
              data-canvas-wheel-lock="true"
              data-canvas-pointer-lock="true"
              role="dialog"
              aria-modal="true"
              aria-label={t('generationCommon.textDocument.label')}
              onPointerDown={(event) => event.stopPropagation()}
              onContextMenu={(event) => event.stopPropagation()}
            >
              {renderDocumentShell(true)}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}

const TextDocumentNode = React.memo(TextDocumentNodeImpl, (prev, next) => prev.node === next.node)
TextDocumentNode.displayName = 'TextDocumentNode'
export default TextDocumentNode
