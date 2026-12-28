import React from 'react'
import { createPortal } from 'react-dom'
import { useEditor, EditorContent, type Editor } from '@tiptap/react'
import { closeHistory } from '@tiptap/pm/history'
import { Slice } from '@tiptap/pm/model'
import { IconDeviceFloppy, IconCopy, IconPaperclip, IconListCheck, IconClipboard, IconMaximize } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import StarterKit from '@tiptap/starter-kit'
import Placeholder from '@tiptap/extension-placeholder'
import { exitSuggestion } from '@tiptap/suggestion'
import { cn } from '../../utils/cn'
import { AssetMention } from './AssetMentionNode'
import { DisconnectedMentions } from './disconnectedMentions'
import { createAssetMentionSuggestion } from './AssetMentionSuggestion'
import type { MentionSuggestionItem } from './AssetMentionSuggestionList'
import { contentToPrompt, promptToContent } from './promptEditorContent'
import type { PromptMentionReference } from './promptMentions'
import {
  createVideoPromptHeadingHighlightPlugin,
  VideoPromptHeadingHighlight,
  videoPromptHeadingHighlightPluginKey,
} from '../common/videoPromptHeadingHighlight'
import { normalizeVideoPromptLayout } from '../common/videoPromptLayout'
import { PromptTextColorHighlight } from '../common/promptTextColorHighlight'

// 生成节点的描述框(规范 §4):Tiptap 编辑器替换原 textarea —— 句中可放 18px 缩略图 chip(@ 内联引用),
// 内容与 node.prompt 字符串双向同步(持久化用 @[asset:url] 标记,见 promptMentions)。
// 纯文字 prompt 完全等价于以前的 textarea 体验;只有插入 chip 时才出现内联图。

type PromptEditorProps = {
  value: string
  onChange: (next: string) => void
  placeholder?: string
  className?: string
  style?: React.CSSProperties
  onBlur?: () => void
  /** 暴露 editor 实例,供「点 tile 插入 chip」等外部命令(insertAssetMention)。 */
  onReady?: (editor: Editor) => void
  /**
   * **有序参考 url 列表**（= 发送时 `@imageN` 的那一份）。只管 chip 编号：初次渲染定编号 + 参考顺序变了实时重编。
   * 与下面的 @ 候选是两件事：候选可以来自素材库/画布（还没成为参考），编号只认已经在槽里的。
   */
  mentionCandidates?: PromptMentionReference[]
  /** 打 @ 时按 query 给候选（当前参考 / 画布 / 素材库三组）。缺省 = 不开 @ 面板。 */
  mentionSearch?: (query: string, insideAssetSection?: boolean) => MentionSuggestionItem[]
  /** 选中候选：负责真的建立引用（建边/落上传槽），返回最终 chip 引用（编号 + 档案措辞）；返回 null = 没插成。 */
  onMentionSelect?: (item: MentionSuggestionItem) => PromptMentionReference | null
  /** S6-4 节点锁:false=只读(Tiptap 官方 editable/setEditable);缺省可编辑。 */
  editable?: boolean
  /** 与参考区加号里的「浏览全部素材」共用同一个入口。 */
  onBrowseAssets?: () => void
  /** 把当前右键选中的文字交给提示词库保存弹窗。 */
  onSaveSelectedText?: (text: string) => void
  /** 放大编辑器打开时暂停底下小编辑器的 @ 面板，避免两个 Suggestion 实例同时弹出。 */
  suggestionEnabled?: boolean
  onExpand?: () => void
}

type TextMenuState = {
  x: number
  y: number
  from: number
  to: number
  selectedText: string
}

export default function PromptEditor({ value, onChange, placeholder, className, style, onBlur, onReady, mentionCandidates, mentionSearch, onMentionSelect, editable, onBrowseAssets, onSaveSelectedText, suggestionEnabled = true, onExpand }: PromptEditorProps): React.JSX.Element {
  const { t } = useTranslation()
  const disconnected = React.useContext(DisconnectedMentions)
  const [textMenu, setTextMenu] = React.useState<TextMenuState | null>(null)
  const onChangeRef = React.useRef(onChange)
  React.useEffect(() => { onChangeRef.current = onChange }, [onChange])
  // 有序参考 url 也留一份 ref：外部 value 变化时 setContent 要用它给 chip 编号（那个 effect 不该依赖它重跑）。
  const orderedUrlsRef = React.useRef<PromptMentionReference[]>(mentionCandidates || [])
  React.useEffect(() => { orderedUrlsRef.current = mentionCandidates || [] }, [mentionCandidates])
  // @ suggestion 的两个回调用 ref 喂(扩展只在 editor 创建时配一次,靠 ref 读最新实现)。
  const searchRef = React.useRef(mentionSearch)
  React.useEffect(() => { searchRef.current = mentionSearch }, [mentionSearch])
  const selectRef = React.useRef(onMentionSelect)
  React.useEffect(() => { selectRef.current = onMentionSelect }, [onMentionSelect])
  const suggestionEnabledRef = React.useRef(suggestionEnabled)
  React.useEffect(() => { suggestionEnabledRef.current = suggestionEnabled }, [suggestionEnabled])
  const suggestionExt = React.useMemo(
    () => createAssetMentionSuggestion({
      getCandidates: (query, insideAssetSection) => searchRef.current?.(query, insideAssetSection) ?? [],
      onSelect: (item) => selectRef.current?.(item) ?? null,
      isEnabled: () => suggestionEnabledRef.current,
    }),
    [],
  )
  // 防控制内容回灌死循环:记下编辑器自身最后产出的字符串,外部 value 等于它就不重设。
  const lastStringRef = React.useRef(value)

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: false, bulletList: false, orderedList: false, blockquote: false, codeBlock: false, horizontalRule: false }),
      Placeholder.configure({ placeholder: placeholder ?? '' }),
      AssetMention,
      suggestionExt,
      VideoPromptHeadingHighlight,
      PromptTextColorHighlight.configure({ surface: 'generation' }),
    ],
    content: promptToContent(value, mentionCandidates),
    editable: editable !== false,
    editorProps: {
      attributes: { class: 'generation-canvas-v2-node__prompt-input outline-0' },
      transformPastedText: normalizeVideoPromptLayout,
      // ProseMirror's default plain-text parser collapses consecutive line breaks.
      clipboardTextParser: (text, $context) => {
        const doc = $context.doc.type.schema.nodeFromJSON(promptToContent(text, orderedUrlsRef.current))
        return Slice.maxOpen(doc.content)
      },
    },
    onUpdate: ({ editor: current }) => {
      const next = contentToPrompt(current.getJSON())
      lastStringRef.current = next
      onChangeRef.current(next)
    },
  })

  React.useEffect(() => {
    if (editor && onReady) onReady(editor)
  }, [editor, onReady])

  // Existing editors can survive a hot update. Register the decoration immediately when this
  // component refreshes; newly created editors already receive it through the extension above.
  React.useEffect(() => {
    if (!editor || editor.isDestroyed || videoPromptHeadingHighlightPluginKey.get(editor.state)) return undefined
    editor.registerPlugin(createVideoPromptHeadingHighlightPlugin())
    return () => {
      editor.unregisterPlugin(videoPromptHeadingHighlightPluginKey)
    }
  }, [editor])

  // 锁切换时同步只读态(官方 setEditable;emitUpdate=false,只读切换不产出内容变更)。
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const next = editable !== false
    if (editor.isEditable !== next) editor.setEditable(next, false)
  }, [editor, editable])

  React.useEffect(() => {
    if (!editor || editor.isDestroyed || suggestionEnabled) return
    // 关闭放大框前底下的小编辑器仍保留内容和光标，但必须立刻销毁它已经打开的候选浮层。
    exitSuggestion(editor.view)
  }, [editor, suggestionEnabled])

  // 外部 value 变化(切节点 / AI 写入)→ 同步进编辑器,跳过自身刚产出的那次。
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    if (value === lastStringRef.current) return
    lastStringRef.current = value
    editor.commands.setContent(promptToContent(value, orderedUrlsRef.current), { emitUpdate: false })
  }, [editor, value])

  // 参考图拖拽重排后，prompt 字符串仍是同一批 url，但 chip 的「图片N」必须按最新列表立即刷新。
  // 只改易失的 index / kind / label 属性，不改持久化内容、不重建编辑器，也不打断当前光标。
  // label 一起刷：档案措辞（6home：图1 / 音频1）跟编号同源，编号变了措辞也得跟着对齐。
  React.useEffect(() => {
    if (!editor || editor.isDestroyed) return
    const references = mentionCandidates || []
    let transaction = editor.state.tr
    let changed = false
    editor.state.doc.descendants((docNode, pos) => {
      if (docNode.type.name !== 'assetMention') return
      const url = String(docNode.attrs.url || '')
      const reference = references.find((candidate) => candidate.url === url)
      const nextIndex = reference?.index ?? null
      const nextKind = reference?.kind ?? docNode.attrs.kind
      const nextLabel = reference?.label ?? null
      if (docNode.attrs.index === nextIndex && docNode.attrs.kind === nextKind && docNode.attrs.label === nextLabel) return
      transaction = transaction.setNodeMarkup(pos, undefined, { ...docNode.attrs, index: nextIndex, kind: nextKind, label: nextLabel })
      changed = true
    })
    if (changed) editor.view.dispatch(transaction.setMeta('addToHistory', false).setMeta('preventUpdate', true))
  }, [editor, mentionCandidates])

  const clearDisconnected = () => {
    if (!editor || editor.isDestroyed || !editor.isEditable) return
    // Delete only the indicated atoms in a single undoable edit. Keep the author's whitespace and selection.
    const transaction = closeHistory(editor.state.tr)
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name !== 'assetMention' || !disconnected.includes(node.attrs.url)) return
      const start = transaction.mapping.map(pos)
      transaction.delete(start, start + node.nodeSize)
    })
    if (!transaction.docChanged) return
    editor.view.dispatch(transaction)
    editor.view.dispatch(closeHistory(editor.state.tr))
    editor.commands.focus()
  }

  React.useEffect(() => {
    if (!textMenu) return undefined
    const close = () => setTextMenu(null)
    const closeOnOutsideLeftClick = (event: PointerEvent) => {
      if (event.button !== 0) return
      const target = event.target
      if (target instanceof Element && target.closest('[data-prompt-text-menu="true"]')) return
      close()
    }
    // 画布节点会在冒泡阶段截断 pointerdown；捕获阶段监听才能保证点回输入框或节点空白处也会收起。
    window.addEventListener('pointerdown', closeOnOutsideLeftClick, true)
    window.addEventListener('blur', close)
    window.addEventListener('keydown', close)
    return () => {
      window.removeEventListener('pointerdown', closeOnOutsideLeftClick, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('keydown', close)
    }
  }, [textMenu])

  const restoreMenuSelection = React.useCallback(() => {
    if (!editor || editor.isDestroyed || !textMenu) return false
    editor.commands.focus()
    editor.commands.setTextSelection({ from: textMenu.from, to: textMenu.to })
    return true
  }, [editor, textMenu])

  const menu = textMenu && editor && typeof document !== 'undefined'
    ? createPortal(
        <div
          data-prompt-text-menu="true"
          role="menu"
          aria-label={t('assetLibrary.textMenu.aria')}
          className="fixed z-[120] w-44 rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper p-1.5 shadow-oxlyc-lg"
          style={{ left: textMenu.x, top: textMenu.y }}
          onPointerDown={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          <button
            type="button"
            role="menuitem"
            disabled={!textMenu.selectedText}
            className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink enabled:hover:bg-oxlyc-ink-05 disabled:opacity-35"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (textMenu.selectedText) void navigator.clipboard?.writeText(textMenu.selectedText).catch(() => undefined)
              setTextMenu(null)
            }}
          >
            <IconCopy size={15} aria-hidden="true" />
            {t('assetLibrary.textMenu.copy')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              editor.commands.focus()
              editor.commands.selectAll()
              setTextMenu(null)
            }}
          >
            <IconListCheck size={15} aria-hidden="true" />
            {t('assetLibrary.textMenu.selectAll')}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={editable === false}
            className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink enabled:hover:bg-oxlyc-ink-05 disabled:opacity-35"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (editable === false || !restoreMenuSelection()) return
              void navigator.clipboard?.readText().then((text) => {
                if (!text || editor.isDestroyed) return
                editor.view.pasteText(text)
              }).catch(() => undefined)
              setTextMenu(null)
            }}
          >
            <IconClipboard size={15} aria-hidden="true" />
            {t('assetLibrary.textMenu.paste')}
          </button>
          <div className="my-1 border-t border-oxlyc-line" />
          <button
            type="button"
            role="menuitem"
            disabled={editable === false || !onBrowseAssets}
            className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink enabled:hover:bg-oxlyc-ink-05 disabled:opacity-35"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setTextMenu(null)
              onBrowseAssets?.()
            }}
          >
            <IconPaperclip size={15} aria-hidden="true" />
            {t('assetLibrary.textMenu.addAsset')}
          </button>
          <button
            type="button"
            role="menuitem"
            disabled={!textMenu.selectedText || !onSaveSelectedText}
            className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink enabled:hover:bg-oxlyc-ink-05 disabled:opacity-35"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (textMenu.selectedText) onSaveSelectedText?.(textMenu.selectedText)
              setTextMenu(null)
            }}
          >
            <IconDeviceFloppy size={15} aria-hidden="true" />
            {t('generationCommon.savePrompt.title')}
          </button>
          {onExpand ? <>
            <div className="my-1 border-t border-oxlyc-line" />
            <button type="button" role="menuitem"
              className="flex w-full items-center gap-2 rounded-oxlyc-sm px-2 py-2 text-left text-body-sm text-oxlyc-ink hover:bg-oxlyc-ink-05"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { setTextMenu(null); onExpand() }}>
              <IconMaximize size={15} aria-hidden="true" />
              {t('generationCommon.composer.expandPrompt')}
            </button>
          </> : null}
        </div>,
        document.body,
      )
    : null

  return (
    <>
      {disconnected.length > 0 && (
        <div className="sticky top-0 z-[1] mb-1 flex flex-wrap items-center justify-between gap-x-2 rounded-oxlyc-sm bg-oxlyc-paper px-1 py-0.5 text-caption text-oxlyc-ink-80">
          <span role="status">{t('assetLibrary.disconnectedMentionSummary', { total: disconnected.length })}</span>
          {editable !== false && (
            <button type="button" data-clear-disconnected-mentions=""
              className="shrink-0 cursor-pointer rounded-oxlyc-sm border-0 bg-transparent px-1 py-0.5 text-caption font-medium text-oxlyc-accent hover:bg-oxlyc-accent-soft"
              onMouseDown={event => event.preventDefault()} onClick={clearDisconnected}>
              {t('assetLibrary.clearDisconnectedMentions')}
            </button>
          )}
        </div>
      )}
      <EditorContent
        editor={editor}
        data-canvas-text-scroll="true"
        onBlur={onBlur}
        onContextMenu={(event) => {
          if (!editor || editor.isDestroyed) return
          event.preventDefault()
          event.stopPropagation()
          const { from, to } = editor.state.selection
          const menuWidth = 176
          const menuHeight = onExpand ? 268 : 230
          setTextMenu({
            x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
            y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
            from,
            to,
            selectedText: window.getSelection()?.toString() || editor.state.doc.textBetween(from, to, '\n'),
          })
        }}
        style={style}
        className={cn('text-oxlyc-ink text-body-sm leading-[1.7] [&_.ProseMirror]:outline-0 [&_.ProseMirror]:min-h-[38px] [&_.ProseMirror_p]:m-0 [&_.is-editor-empty]:before:text-oxlyc-ink-40 [&_.is-editor-empty]:before:content-[attr(data-placeholder)] [&_.is-editor-empty]:before:float-left [&_.is-editor-empty]:before:pointer-events-none [&_.is-editor-empty]:before:h-0', className)}
      />
      {menu}
    </>
  )
}
