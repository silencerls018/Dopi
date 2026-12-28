import React from 'react'
import { useTranslation } from 'react-i18next'
import { EditorContent, type Editor, type JSONContent } from '@tiptap/react'
import { withEditedScript } from './scriptStructure'
import { registerWriterEditor } from './writer/writerEdit'
import { IconScissors } from '@tabler/icons-react'
import { findPassage, indexScript, useScriptReturn } from './scriptLinks'
import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { toast } from '../../ui/toast'
import SelectionGeneratePopover from './SelectionGeneratePopover'
import { WorkbenchIconButton } from '../../design/workbenchActions'
import { cn } from '../../utils/cn'
import { useWorkbenchStore } from '../workbenchStore'
import { normalizeWorkbenchContentJson, type CreationDocumentTools } from '../workbenchTypes'
import { useTransientScrollingClass } from './useTransientScrollingClass'
import { isEditorReady, useOxlycRichTextEditor } from '../common/useOxlycRichTextEditor'
import { buildRichTextActions, type RichTextAction } from '../common/richTextActions'
import { extractWorkbenchDocumentText } from './creationAiModes'
import type { ScriptScene } from './scriptOutline'
import { readScriptSceneContent, replaceScriptSceneContent } from './scriptDocumentContent'
import {
  nextWorkbenchEditorFontScale,
  readWorkbenchEditorFontScale,
  saveWorkbenchEditorFontScale,
} from './workbenchEditorFontScale'

// 工具栏分组：格式按语义分 3 簇（强调 / 标题 / 列表·引用）靠左，历史（撤销/重做）推到右端。
// 之前用一个 flex-1 spacer 把 9 个按钮全挤到左侧、右边 ~570px 浪费 —— 这里按语义两端锚定。
const TOOLBAR_LEFT_GROUPS: readonly (readonly string[])[] = [
  ['bold', 'italic'],
  ['h1', 'h2'],
  ['bullet-list', 'ordered-list', 'blockquote'],
]
const TOOLBAR_RIGHT_GROUP: readonly string[] = ['undo', 'redo']
function ToolbarButton({ action }: { action: RichTextAction }): React.JSX.Element {
  return (
    <WorkbenchIconButton
      className={cn(
        'workbench-editor-toolbar__button',
        'w-[30px] h-[30px] inline-grid place-items-center',
        'border border-transparent rounded-oxlyc-sm',
        'bg-transparent text-workbench-muted cursor-pointer',
        'hover:bg-workbench-hover',
        'disabled:cursor-not-allowed disabled:opacity-[0.38]',
      )}
      label={action.label}
      data-active={action.active ? 'true' : 'false'}
      disabled={action.disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={action.onClick}
      icon={action.icon}
    />
  )
}

function ToolbarDivider(): React.JSX.Element {
  return <div className="w-px h-[18px] bg-workbench-border mx-1" aria-hidden="true" />
}

function WorkbenchEditorToolbar({ editor, split }: { editor: Editor | null; split?: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const actions = buildRichTextActions(editor)
  if (actions.length === 0) {
    return (
      <div
        className={cn(
          'workbench-editor-toolbar',
          'h-[44px] flex items-center gap-1 px-3',
          'border-b border-workbench-border-soft bg-workbench-surface',
        )}
        aria-label={t('creationAi.editor.toolbarAria')}
      />
    )
  }
  const byId = new Map(actions.map((action) => [action.id, action]))
  const pick = (ids: readonly string[]) => ids.map((id) => byId.get(id)).filter((a): a is RichTextAction => Boolean(a))
  const leftGroups = TOOLBAR_LEFT_GROUPS.map(pick).filter((group) => group.length > 0)
  const rightGroup = pick(TOOLBAR_RIGHT_GROUP)
  return (
    <div
      className={cn(
        'workbench-editor-toolbar',
        'h-[44px] flex items-center gap-1 px-3',
        'border-b border-workbench-border-soft bg-workbench-surface',
      )}
      aria-label={t('creationAi.editor.toolbarAria')}
    >
      {leftGroups.map((group, index) => (
        <React.Fragment key={group[0]?.id ?? index}>
          {index > 0 ? <ToolbarDivider /> : null}
          {group.map((action) => (
            <ToolbarButton key={action.id} action={action} />
          ))}
        </React.Fragment>
      ))}
      {split && <WorkbenchIconButton className="scene-split" label={t('creationAi.studio.split')}
        onMouseDown={event => event.preventDefault()} onClick={split} icon={<IconScissors size={16}/>} />}
      <div className="flex-1" aria-hidden="true" />
      {rightGroup.map((action) => (
        <ToolbarButton key={action.id} action={action} />
      ))}
    </div>
  )
}

export default function WorkbenchEditor({ scene = null, startWriting = false, onSplit, onAsk }: {
  scene?: ScriptScene | null; startWriting?: boolean; onSplit?: (line: number) => void; onAsk?: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const workbenchDocument = useWorkbenchStore((state) => state.workbenchDocument)
  const setWorkbenchDocument = useWorkbenchStore((state) => state.setWorkbenchDocument)
  const setCreationDocumentTools = useWorkbenchStore((state) => state.setCreationDocumentTools)
  const setCreationSelectionText = useWorkbenchStore((state) => state.setCreationSelectionText)
  const [selectionState, setSelectionState] = React.useState({ text: '', version: 0 })
  const [fontScale, setFontScale] = React.useState(readWorkbenchEditorFontScale)
  const scrollRef = useTransientScrollingClass<HTMLDivElement>('workbench-scrollbar-visible')
  const workbenchDocumentRef = React.useRef(workbenchDocument)

  React.useEffect(() => {
    workbenchDocumentRef.current = workbenchDocument
  }, [workbenchDocument])

  const editorContent = React.useMemo(() => {
    if (!scene) return normalizeWorkbenchContentJson(workbenchDocument.contentJson) as JSONContent
    return readScriptSceneContent(workbenchDocument.contentJson, scene, workbenchDocument.sceneBreaks)
  }, [scene, workbenchDocument.contentJson, workbenchDocument.sceneBreaks])

  const handleChange = React.useCallback(
    (contentJson: JSONContent) => {
      const currentDocument = workbenchDocumentRef.current
      const next = scene ? replaceScriptSceneContent(currentDocument.contentJson, scene, contentJson, currentDocument.sceneBreaks) : contentJson
      const updated = withEditedScript(currentDocument, next)
      workbenchDocumentRef.current = updated
      setWorkbenchDocument(updated)
    },
    [scene, setWorkbenchDocument],
  )

  const handleSelectionChange = React.useCallback(
    (text: string) => {
      setSelectionState((current) => {
        if (!current.text && !text.trim()) return current
        return { text, version: current.version + 1 }
      })
      setCreationSelectionText(text)
    },
    [setCreationSelectionText],
  )

  const clearSelectionText = React.useCallback(() => {
    setSelectionState((current) => ({ text: '', version: current.version + 1 }))
    setCreationSelectionText('')
  }, [setCreationSelectionText])

  const { editor, tools } = useOxlycRichTextEditor({
    content: editorContent,
    placeholder: t('creationAi.editor.placeholder'),
    highlightVideoPromptHeadings: true,
    highlightPromptTextColorRules: true,
    onChange: handleChange,
    onSelectionChange: handleSelectionChange,
  })

  React.useEffect(() => registerWriterEditor(editor), [editor])
  const request = useScriptReturn(s => s.request)
  React.useEffect(() => {
    if (!isEditorReady(editor) || !startWriting || request) return
    editor.commands.focus('end')
  }, [editor, startWriting, request])
  React.useEffect(() => {
    if (!editor || !request || request.projectId !== getDesktopActiveProjectId() ||
        (scene?.code || '') !== request.link.sceneCode) return
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed || request !== useScriptReturn.getState().request) return
      useScriptReturn.setState({ request: null })
      const match = findPassage(editor.state.doc, request.link, scene?.code)
      if (!match) {
        toast(t('creationAi.studio.missing'), 'warning')
        return
      }
      editor.chain().focus().setTextSelection(match).scrollIntoView().run()
      // The editor may have stayed mounted with this exact range selected while the canvas was visible.
      handleSelectionChange(tools.readSelectionText())
    })
    return () => cancelAnimationFrame(frame)
  }, [editor, request, scene?.code, t, handleSelectionChange, tools])
  React.useEffect(() => () => setCreationSelectionText(''), [setCreationSelectionText])

  React.useEffect(() => {
    const handleFocusScene = (event: Event): void => {
      if (!isEditorReady(editor)) return
      const line = (event as CustomEvent<{ line?: number }>).detail?.line
      if (line !== undefined && Number.isSafeInteger(line) && line >= 0) {
        const { text, spans } = indexScript(editor.state.doc)
        const offset = line === 0 ? 0 : text.split('\n').slice(0, line).join('\n').length + 1
        const hit = spans.find(item => item.start <= offset && item.start + item.length > offset)
        if (hit) editor.chain().focus().setTextSelection(hit.pos + offset - hit.start).scrollIntoView().run()
        return
      }
      const heading = (event as CustomEvent<{ heading?: string }>).detail?.heading?.trim()
      if (!heading) return
      let targetPosition: number | null = null
      editor.state.doc.descendants((node, position) => {
        if (targetPosition !== null) return false
        if (!node.isText || !node.text) return true
        const offset = node.text.indexOf(heading)
        if (offset < 0) return true
        targetPosition = Math.max(1, position + offset)
        return false
      })
      if (targetPosition !== null) {
        editor.chain().focus().setTextSelection(targetPosition).scrollIntoView().run()
      }
    }
    window.addEventListener('oxlyc:creation-focus-scene', handleFocusScene)
    return () => window.removeEventListener('oxlyc:creation-focus-scene', handleFocusScene)
  }, [editor])

  React.useEffect(() => {
    const scrollElement = scrollRef.current
    if (!scrollElement) return undefined
    const handleWheel = (event: WheelEvent): void => {
      if (!event.altKey) return
      event.preventDefault()
      event.stopPropagation()
      setFontScale((current) => {
        const next = nextWorkbenchEditorFontScale(current, event.deltaY)
        saveWorkbenchEditorFontScale(next)
        return next
      })
    }
    scrollElement.addEventListener('wheel', handleWheel, { passive: false })
    return () => scrollElement.removeEventListener('wheel', handleWheel)
  }, [scrollRef])

  // Publish creation document tools = the shared rich-text read/write surface (read full/selection,
  // insert/replace/append). The AI panel reads these to apply approved write-tool calls.
  const creationDocumentToolsRef = React.useRef<CreationDocumentTools | null>(null)
  React.useEffect(() => {
    if (!editor) return
    const toolsApi: CreationDocumentTools = {
      readFullText: () => extractWorkbenchDocumentText(workbenchDocumentRef.current),
      readSelectionText: tools.readSelectionText,
      insertAtCursor: tools.insertAtCursor,
      replaceSelection: tools.replaceSelection,
      appendToEnd: tools.appendToEnd,
    }
    setCreationDocumentTools(toolsApi)
    creationDocumentToolsRef.current = toolsApi
    return () => {
      if (creationDocumentToolsRef.current === toolsApi) {
        setCreationDocumentTools(null)
        creationDocumentToolsRef.current = null
      }
    }
  }, [editor, tools, setCreationDocumentTools])

  return (
    <section
      className={cn(
        'workbench-editor',
        'relative w-full h-full min-h-0',
        'grid grid-rows-[44px_minmax(0,1fr)]',
        'border border-workbench-border rounded-workbench',
        'bg-workbench-surface-solid shadow-workbench-md',
        'overflow-hidden',
      )}
      aria-label={t('creationAi.editor.documentAria')}
      style={{ '--workbench-editor-font-scale': fontScale } as React.CSSProperties}
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
    >
      <WorkbenchEditorToolbar editor={editor} split={onSplit && editor ? () => {
        const { text, spans } = indexScript(editor.state.doc)
        const cursor = editor.state.selection.from
        const hit = spans.find(item => item.pos + item.length >= cursor)
        if (!hit) { onSplit(-1); return }
        const point = hit.start + Math.max(0, cursor - hit.pos)
        const leading = scene ? 0 : text.slice(0, text.length - text.trimStart().length).split('\n').length - 1
        onSplit((scene?.startLine ?? 0) + text.slice(0, point).split('\n').length - 1 - leading)
      } : undefined} />
      <SelectionGeneratePopover
        editor={editor}
        sceneCode={scene?.code}
        onAsk={onAsk}
        selectedText={selectionState.text}
        selectionVersion={selectionState.version}
        onCreated={clearSelectionText}
      />
      <div
        ref={scrollRef}
        className={cn(
          'workbench-editor__scroll',
          'min-w-0 min-h-0 overflow-auto',
          // Tiptap Placeholder 渲染：空文档第一段显示 data-placeholder（仿 PromptEditor，
          // 补上创作编辑器缺失的 ::before 规则——根因，不是只在这一处贴症状）。
          '[&_.is-editor-empty]:before:content-[attr(data-placeholder)]',
          '[&_.is-editor-empty]:before:text-oxlyc-ink-40 [&_.is-editor-empty]:before:float-left',
          '[&_.is-editor-empty]:before:pointer-events-none [&_.is-editor-empty]:before:h-0',
        )}
      >
        <EditorContent editor={editor} />
      </div>
    </section>
  )
}
