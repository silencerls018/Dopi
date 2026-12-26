import { uiText } from '../../../../../electron/i18n/uiText'
/**
 * TextDocumentNode — `text`-kind 节点的可编辑 body（C5）。
 *
 * - **拖动 vs 编辑**：画布态正文只负责预览，标题栏和正文都可拖动；双击正文后进入放大编辑态。
 * - **键盘**：正文 stopPropagation keydown/keyup，让文字编辑键始终由输入框处理。
 * - **持久化**：实时写 store（persist:false），失焦 commit。
 * - **格式条（P2）**：编辑（聚焦）时浮在节点上方，不占节点高度、不依赖选区；与创作区共用
 *   buildRichTextActions（一份定义两个壳）。
 *
 * 复用唯一真相源 useOxlycRichTextEditor。本组件只渲染 body，节点选中/拖动/缩放由 BaseGenerationNode 提供。
 */
import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconGripVertical, IconRefresh, IconSparkles } from '../../../../vendor/tablerIcons'
import { EditorContent, useEditorState, type JSONContent } from '@tiptap/react'
import { cn } from '../../../../utils/cn'
import type { GenerationCanvasNode, TiptapDocJson } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { useOxlycRichTextEditor } from '../../../common/useOxlycRichTextEditor'
import { buildRichTextActions } from '../../../common/richTextActions'
import {
  deriveLinkedMarkdownPromptNode,
  deriveLinkedMarkdownPromptNodes,
  linkedMarkdownNodePatch,
  linkedMarkdownPromptOptions,
  parseLinkedMarkdownPrompts,
  selectedLinkedMarkdownPrompt,
  syncLinkedMarkdownPromptTargets,
  syncLinkedMarkdownPromptTarget,
} from '../../model/linkedMarkdownPrompts'
import { FOCUS_GENERATION_NODE_EVENT } from '../nodeSizing'
import { toast } from '../../../../ui/toast'
import { confirmDialog } from '../../../../design'
import { useGenerationModelOptions } from '../../adapters/modelOptionsAdapter'
import { buildBatchModelAspectPatch, markdownBatchAspectSettings } from '../buildBatchModelAspectPatch'
import { markdownResolutionPatch, markdownResolutionTiers } from '../markdownVideoSettings'
import { resolveRenderedControls } from '../nodeModelArchetype'
import { captureMarkdownSource, prepareMarkdownVideoAssets } from '../../../project/prepareMarkdownVideoAssets'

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

function TextDocumentNodeImpl({ node }: Props): JSX.Element {
  const { t } = useTranslation()
  const updateNode = useGenerationCanvasStore((state) => state.updateNode)
  const commitPersistedChange = useGenerationCanvasStore((state) => state.commitPersistedChange)
  const [refreshingMarkdown, setRefreshingMarkdown] = React.useState(false)
  const [expanded, setExpanded] = React.useState(false)
  const [fontScale, setFontScale] = React.useState(1)
  const documentScrollRef = React.useRef<HTMLElement | null>(null)
  const imageModelOptions = useGenerationModelOptions('image')
  const videoModelOptions = useGenerationModelOptions('video')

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
  }, [expanded])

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
  }, [expanded])

  const content = React.useMemo<JSONContent>(() => (node.contentJson ?? EMPTY_DOC) as JSONContent, [node.contentJson])

  const handleChange = React.useCallback(
    (json: JSONContent) => {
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
    selector: ({ editor: current }) => ({ focused: Boolean(current?.isFocused) }),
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
  }, [resultId, pendingApplyId, node.id, node.result?.text, tools])

  const showPlaceholder = isDocEmpty(node.contentJson)
  const actions = buildRichTextActions(editor)
  const markdownOptions = linkedMarkdownPromptOptions(node)
  const rawMarkdownOptions = React.useMemo(
    () => (Array.isArray(node.meta?.markdownPromptOptions) ? node.meta.markdownPromptOptions : []),
    [node.meta?.markdownPromptOptions],
  )
  const selectedMarkdownPrompt = selectedLinkedMarkdownPrompt(node)
  const markdownLinkUrl = typeof node.meta?.markdownLinkUrl === 'string' ? node.meta.markdownLinkUrl : ''
  const markdownRefreshHint =
    !markdownLinkUrl ? '重新解析当前 MD 提示词并同步未修改的节点'
    : node.meta?.source === 'project-asset'
      ? '刷新项目内 MD 副本并同步未修改的节点；电脑上的原文件改动不会自动进入此副本'
      : '重新读取关联 MD 文件并同步未修改的节点；手动修改发生冲突时询问'
  const isLinkedMarkdown = Array.isArray(node.meta?.markdownPromptOptions) || /\.md$/i.test(node.title || '')
  const batchNodeKind = node.meta?.markdownBatchNodeKind === 'image' ? 'image' : 'video'
  const batchModelOptions = batchNodeKind === 'image' ? imageModelOptions : videoModelOptions
  const batchModelMetaKey = batchNodeKind === 'image' ? 'markdownBatchImageModel' : 'markdownBatchVideoModel'
  const batchModelVendorMetaKey =
    batchNodeKind === 'image' ? 'markdownBatchImageModelVendor' : 'markdownBatchVideoModelVendor'
  const savedBatchModel =
    typeof node.meta?.[batchModelMetaKey] === 'string' ? (node.meta[batchModelMetaKey] as string) : ''
  const savedBatchModelVendor =
    typeof node.meta?.[batchModelVendorMetaKey] === 'string' ? (node.meta[batchModelVendorMetaKey] as string) : ''
  const batchModelOption =
    batchModelOptions.find(
      (option) =>
        option.value === savedBatchModel && (!savedBatchModelVendor || option.vendor === savedBatchModelVendor),
    ) || batchModelOptions[0]
  const batchModelValue = batchModelOption?.value || ''
  const batchModelVendor = batchModelOption?.vendor || ''
  const { options: aspectOptions, value: batchAspectRatio, supported: supportedRatios } = React.useMemo(
    () => markdownBatchAspectSettings(batchNodeKind, isLinkedMarkdown ? batchModelOption : undefined, node.meta?.markdownBatchAspectRatio),
    [batchNodeKind, isLinkedMarkdown, batchModelOption, node.meta?.markdownBatchAspectRatio],
  )
  const batchModelSelectValue = batchModelOption ? `${batchModelVendor}\u001f${batchModelValue}` : ''
  const resolutionOptions = React.useMemo(() => {
    if (!isLinkedMarkdown || batchNodeKind !== 'video' || !batchModelOption) return []
    const controls = resolveRenderedControls(batchModelOption, {}, false, true)
    return markdownResolutionTiers.filter((tier) => markdownResolutionPatch(controls, tier))
  }, [batchModelOption, batchNodeKind, isLinkedMarkdown])
  const batchResolution = resolutionOptions.find((tier) => tier === node.meta?.markdownBatchVideoResolution) || ''
  const parsedMarkdownOptions = React.useMemo(
    () => (isLinkedMarkdown ? parseLinkedMarkdownPrompts(node.prompt || '') : []),
    [isLinkedMarkdown, node.prompt],
  )
  React.useEffect(() => {
    if (!isLinkedMarkdown) return
    const currentSerialized = JSON.stringify(rawMarkdownOptions)
    const parsedSerialized = JSON.stringify(parsedMarkdownOptions)
    if (!Array.isArray(node.meta?.markdownPromptOptions) || currentSerialized !== parsedSerialized) {
      const selected =
        parsedMarkdownOptions.find((option) => option.id === selectedMarkdownPrompt?.id) ||
        parsedMarkdownOptions.find((option) => option.title === selectedMarkdownPrompt?.title) ||
        parsedMarkdownOptions[0]
      updateNode(node.id, {
        meta: {
          ...(node.meta || {}),
          markdownPromptOptions: parsedMarkdownOptions,
          markdownSelectedPromptId: selected?.id || '',
        },
      })
    }
  }, [
    isLinkedMarkdown,
    node.id,
    node.meta,
    parsedMarkdownOptions,
    rawMarkdownOptions,
    selectedMarkdownPrompt,
    updateNode,
  ])
  const applyBatchSettings = React.useCallback((ids: string[]) => {
    let skipped = 0
    const adjustments = new Set<string>()
    for (const id of ids) {
      const store = useGenerationCanvasStore.getState()
      const target = store.nodes.find((candidate) => candidate.id === id)
      if (!target || target.kind !== batchNodeKind) continue
      const settings = buildBatchModelAspectPatch({
        node: target, nodes: store.nodes, edges: store.edges, modelOptions: batchModelOptions,
        value: batchModelValue, vendor: batchModelVendor,
      }, batchAspectRatio, batchResolution)
      if (!settings) {
        skipped += 1
        continue
      }
      store.updateNode(id, settings.patch)
      if (settings.durationAdjustment) {
        const { requested, applied } = settings.durationAdjustment
        adjustments.add(`${requested}s → ${applied === null ? uiText('markdownModelDefault') : applied + 's'}`)
      }
    }
    if (skipped) toast(uiText('markdownSkippedSettings', { count: skipped }), 'info')
    if (adjustments.size) toast(uiText('markdownDurationAdjusted', { changes: [...adjustments].join('、') }), 'info')
    return skipped
  }, [batchNodeKind, batchModelOptions, batchModelValue, batchModelVendor, batchAspectRatio, batchResolution])

  const handleMarkdownPromptChange = React.useCallback(
    async (event: React.ChangeEvent<HTMLSelectElement>): Promise<void> => {
      const selectedId = event.target.value
      try {
        const origin = captureMarkdownSource(node.id)
        const preparedVideos = await prepareMarkdownVideoAssets(origin, origin.assertCurrent(), { optionId: selectedId })
        const current = origin.assertCurrent()
        updateNode(node.id, { meta: { ...current.meta, markdownSelectedPromptId: selectedId } })
        const result = deriveLinkedMarkdownPromptNode(useGenerationCanvasStore.getState(), node.id, selectedId, { preparedVideos })
        const targetId = result.nodeIds[0]
        if (!targetId) return
        if (result.created && batchNodeKind === 'video' && batchModelValue) applyBatchSettings([targetId])
        setExpanded(false)
        window.dispatchEvent(new CustomEvent(FOCUS_GENERATION_NODE_EVENT, { detail: { nodeId: targetId } }))
      } catch (error) {
        toast(error instanceof Error ? error.message : String(error), 'error')
      }
    },
    [node.id, updateNode, batchNodeKind, batchModelValue, applyBatchSettings],
  )
  const refreshLinkedMarkdown = React.useCallback(async (): Promise<void> => {
    if (refreshingMarkdown) return
    setRefreshingMarkdown(true)
    try {
      const origin = captureMarkdownSource(node.id)
      let markdown = node.prompt || ''
      if (markdownLinkUrl) {
        const response = await fetch(markdownLinkUrl, { cache: 'no-store' })
        if (!response.ok) throw new Error(`Markdown read failed: ${response.status}`)
        markdown = await response.text()
      }
      const current = origin.assertCurrent()
      const patch = linkedMarkdownNodePatch(current, markdown)
      const preparedVideos = await prepareMarkdownVideoAssets(origin, { ...current, ...patch }, { refresh: true })
      const latestPatch = linkedMarkdownNodePatch(origin.assertCurrent(), markdown)
      updateNode(node.id, markdownLinkUrl ? latestPatch : { meta: latestPatch.meta })
      syncLinkedMarkdownPromptTargets(useGenerationCanvasStore.getState(), node.id, preparedVideos)
      const refreshed = captureMarkdownSource(node.id)
      const state = useGenerationCanvasStore.getState()
      const connected = new Set(
        state.edges
          .filter((edge) => edge.source === node.id && (edge.mode ?? 'reference') === 'reference')
          .map((edge) => edge.target),
      )
      const conflicts = state.nodes.filter(
        (target) =>
          connected.has(target.id) &&
          target.meta?.markdownPromptSourceNodeId === node.id &&
          target.meta?.markdownPromptSyncStatus === 'conflict',
      )
      const missing = state.nodes.filter(
        (target) =>
          connected.has(target.id) &&
          target.meta?.markdownPromptSourceNodeId === node.id &&
          target.meta?.markdownPromptSyncStatus === 'missing',
      )
      if (
        conflicts.length &&
        (await confirmDialog({
          title: uiText('keepYourEditsOrUseTheMarkdownPrompts'),
          message: uiText('nodesHaveManualEditsOrLackPreviousSync', { value1: conflicts.length, value2: conflicts.map((target) => target.title).join('、') }),
          confirmLabel: uiText('overwriteWithMarkdown'),
          cancelLabel: uiText('keepMyEdits'),
          danger: true,
        }))
      ) {
        refreshed.assertCurrent()
        conflicts.forEach((target) => {
          const latest = useGenerationCanvasStore.getState()
          const currentTarget = latest.nodes.find((candidate) => candidate.id === target.id)
          if (
            currentTarget?.prompt !== target.prompt ||
            !latest.edges.some(
              (edge) =>
                edge.source === node.id && edge.target === target.id && (edge.mode ?? 'reference') === 'reference',
            )
          )
            return
          syncLinkedMarkdownPromptTarget(latest, node.id, target.id, 'assigned', true, preparedVideos)
        })
      }
      if (missing.length) toast(uiText('sourcePromptsForNodesWereDeletedOrRenamed', { value1: missing.length }), 'info')
      toast(t('generationCommon.textDocument.markdownRefreshed'), 'success')
    } catch (error) {
      toast(error instanceof Error ? error.message : t('generationCommon.textDocument.markdownReadFailed'), 'error')
    } finally {
      setRefreshingMarkdown(false)
    }
  }, [markdownLinkUrl, node, refreshingMarkdown, t, updateNode])
  const [deriving, setDeriving] = React.useState(false)
  const derivePromptNodes = React.useCallback(async (): Promise<void> => {
    if (deriving) return
    setDeriving(true)
    try {
      const origin = captureMarkdownSource(node.id)
      const probe: GenerationCanvasNode = { ...node, kind: batchNodeKind, title: '', meta: {} }
      if (
        !buildBatchModelAspectPatch(
          {
            node: probe,
            nodes: [probe],
            edges: [],
            modelOptions: batchModelOptions,
            value: batchModelValue,
            vendor: batchModelVendor,
          },
          batchAspectRatio,
          batchResolution,
        )
      ) {
        toast(uiText('markdownUnsupportedSettings', { settings: [batchAspectRatio, batchResolution].filter(Boolean).join(' · ') }), 'info')
        return
      }
      const preparedVideos = await prepareMarkdownVideoAssets(origin, origin.assertCurrent(), { kind: batchNodeKind })
      origin.assertCurrent()
      const store = useGenerationCanvasStore.getState()
      const existingIds = new Set(store.nodes.map((target) => target.id))
      const result = deriveLinkedMarkdownPromptNodes(store, node.id, {
        kind: batchNodeKind,
        aspectRatio: batchAspectRatio,
        preparedVideos,
      })
      applyBatchSettings(result.nodeIds.filter((id) => !existingIds.has(id)))
      const updateExisting =
        result.reused > 0 &&
        (await confirmDialog({
          title: uiText('markdownUpdateSettingsTitle'),
          message: batchNodeKind === 'video'
            ? uiText('markdownUpdateVideoSettings', {
                count: result.reused, model: batchModelOption?.label || batchModelValue,
                ratio: batchAspectRatio, resolution: batchResolution || uiText('markdownModelDefault'),
              })
            : uiText('nodesAlreadyExistUpdateTheirModelToAnd', {
                value1: result.reused, value2: batchModelOption?.label || batchModelValue, value3: batchAspectRatio,
              }),
          confirmLabel: uiText('markdownUpdateSettings'),
          cancelLabel: uiText('keepExistingSettings'),
        }))
      if (updateExisting) origin.assertCurrent()
      const skipped = updateExisting ? applyBatchSettings(result.nodeIds.filter((id) => existingIds.has(id))) : 0
      if (result.created > 0) {
        toast(t('generationCommon.textDocument.derivedPromptNodes', { count: result.created }), 'success')
      } else if (result.reused > 0) {
        toast(
          updateExisting
            ? uiText('markdownUpdatedSettings', { count: result.reused - skipped })
            : t('generationCommon.textDocument.promptNodesAlreadyExist', { count: result.reused }),
          'info',
        )
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setDeriving(false)
    }
  }, [
    batchAspectRatio,
    batchResolution,
    applyBatchSettings,
    batchModelOptions,
    batchModelValue,
    batchModelVendor,
    batchModelOption,
    batchNodeKind,
    node,
    t,
    deriving,
  ])

  const handleDocumentDoubleClick = React.useCallback((event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setExpanded(true)
  }, [])

  const handleExpandedDoubleClick = React.useCallback((event: React.MouseEvent): void => {
    event.preventDefault()
    event.stopPropagation()
    setExpanded(false)
  }, [])

  const renderDocumentShell = (isExpanded: boolean): JSX.Element => (
    <div
      className={cn('relative', isExpanded ? 'h-[calc(100vh-32px)] w-[calc(100vw-32px)]' : 'h-full w-full')}
    >
      {/* 浮动格式条：编辑时浮在节点上方（不占节点高度）。 */}
      {editor && isExpanded && isFocused ? (
        <div
          role="toolbar"
          aria-label={t('generationCommon.textDocument.formattingAria')}
          onPointerDown={(event) => event.stopPropagation()}
          className={cn(
            'absolute left-1/2 top-[-44px] z-[9] -translate-x-1/2',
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

      <div className="flex h-full min-w-0 w-full flex-col overflow-hidden rounded-oxlyc bg-oxlyc-paper shadow-oxlyc-md ring-1 ring-inset ring-oxlyc-line">
        <header
          className={cn(
            'shrink-0 flex items-center gap-1 h-7 px-2',
            'border-b border-oxlyc-line-soft text-oxlyc-ink-40',
            isExpanded ? 'cursor-default' : 'cursor-grab select-none',
          )}
          aria-label={t('generationCommon.textDocument.dragAria')}
        >
          <IconGripVertical size={13} stroke={1.8} aria-hidden="true" />
          <span className="text-micro font-medium tracking-[0.04em]">{t('generationCommon.textDocument.label')}</span>
        </header>

        <section
          ref={documentScrollRef}
          data-canvas-text-scroll="true"
          data-markdown-document-surface={isExpanded ? 'editor' : 'preview'}
          className={cn(
            'relative flex-1 min-h-0 overflow-auto',
            isExpanded
              ? 'cursor-text select-text touch-auto'
              : 'group/text-preview cursor-grab select-none touch-none active:cursor-grabbing',
            '[&_.ProseMirror]:outline-none [&_.ProseMirror:focus]:outline-none [&_.ProseMirror:focus-visible]:outline-none',
          )}
          style={{ '--workbench-editor-font-scale': fontScale } as React.CSSProperties}
          onDoubleClickCapture={isExpanded ? handleExpandedDoubleClick : handleDocumentDoubleClick}
          onKeyDown={(event) => event.stopPropagation()}
          onKeyUp={(event) => event.stopPropagation()}
          onBlur={() => commitPersistedChange()}
        >
          {!isExpanded ? (
            <div
              role="tooltip"
              className={cn(
                'pointer-events-none absolute left-1/2 top-3 z-[3] -translate-x-1/2 whitespace-nowrap',
                'rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper/95 px-2 py-1 text-micro text-oxlyc-ink-60 shadow-oxlyc-sm backdrop-blur-sm',
                'opacity-0 transition-opacity duration-150 delay-150 group-hover/text-preview:opacity-100',
              )}
            >
              {t('generationCommon.textDocument.doubleClickToEdit')}
            </div>
          ) : null}
          {showPlaceholder ? (
            <span className="pointer-events-none absolute left-8 top-6 text-title leading-relaxed text-oxlyc-ink-40">
              {t('generationCommon.textDocument.placeholder')}
            </span>
          ) : null}
          <EditorContent
            editor={editor}
            data-canvas-text-scroll="true"
            className={isExpanded ? undefined : 'pointer-events-none'}
          />
        </section>

        {isLinkedMarkdown ? (
          <footer
            className="grid min-w-0 shrink-0 gap-2 overflow-y-auto border-t border-oxlyc-line bg-oxlyc-bg/55 p-2.5"
            style={{ gridTemplateColumns: 'minmax(0, 1fr)', maxHeight: 'calc(100% - 28px)' }}
            data-canvas-text-scroll="true"
            onPointerDown={(event) => event.stopPropagation()}
          >
            <div className="grid min-w-0 gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 120px), 1fr))' }}>
              <label className="grid min-w-0 gap-1 text-micro text-oxlyc-ink-60">
                <span>{uiText('nodeType')}</span>
                <select
                  className="h-7 min-w-0 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-1.5 text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent"
                  value={batchNodeKind}
                  onChange={(event) =>
                    updateNode(node.id, {
                      meta: { ...(node.meta || {}), markdownBatchNodeKind: event.target.value },
                    })
                  }
                >
                  <option value="video">{uiText('videoNode')}</option>
                  <option value="image">{uiText('imageNode')}</option>
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-micro text-oxlyc-ink-60">
                <span>{uiText('defaultModel')}</span>
                <select
                  className="h-7 min-w-0 truncate rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-1.5 text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent disabled:opacity-50"
                  value={batchModelSelectValue}
                  disabled={batchModelOptions.length === 0}
                  onChange={(event) => {
                    const separator = event.target.value.indexOf('\u001f')
                    const vendor = separator >= 0 ? event.target.value.slice(0, separator) : ''
                    const model = separator >= 0 ? event.target.value.slice(separator + 1) : event.target.value
                    updateNode(node.id, {
                      meta: {
                        ...(node.meta || {}),
                        [batchModelMetaKey]: model,
                        [batchModelVendorMetaKey]: vendor,
                      },
                    })
                  }}
                >
                  {batchModelOptions.length === 0 ? <option value="">{uiText('noAvailableModels')}</option> : null}
                  {batchModelOptions.map((option) => (
                    <option
                      key={`${option.vendor || ''}:${option.value}`}
                      value={`${option.vendor || ''}\u001f${option.value}`}
                    >
                      {option.label}
                      {option.vendorName ? ` · ${option.vendorName}` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid min-w-0 gap-1 text-micro text-oxlyc-ink-60">
                <span>{uiText('sharedAspectRatio')}</span>
                <select
                  className="h-7 min-w-0 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-1.5 text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent"
                  value={batchAspectRatio}
                  onChange={(event) =>
                    updateNode(node.id, {
                      meta: { ...(node.meta || {}), markdownBatchAspectRatio: event.target.value },
                    })
                  }
                >
                  {aspectOptions.map(ratio => (
                    <option key={ratio} value={ratio} disabled={supportedRatios && !supportedRatios.includes(ratio)}>{ratio}</option>
                  ))}
                </select>
              </label>
              {batchNodeKind === 'video' && (
                <label className="grid min-w-0 gap-1 text-micro text-oxlyc-ink-60">
                  <span>{uiText('markdownVideoResolution')}</span>
                  <select
                    className="h-7 min-w-0 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-1.5 text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent disabled:opacity-50"
                    value={batchResolution}
                    disabled={!resolutionOptions.length}
                    onChange={(event) => updateNode(node.id, {
                      meta: { ...node.meta, markdownBatchVideoResolution: event.target.value },
                    })}
                  >
                    <option value="">{uiText('markdownModelDefault')}</option>
                    {resolutionOptions.map((tier) => <option key={tier} value={tier}>{tier}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="grid min-w-0 gap-1.5" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
              {markdownOptions.length > 0 ? (
                <select
                  className="h-8 w-full min-w-0 truncate rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-caption text-oxlyc-ink outline-none"
                  value={selectedMarkdownPrompt?.id || ''}
                  aria-label={t('generationCommon.textDocument.markdownPromptChoice')}
                  title={t('generationCommon.textDocument.markdownPromptChoice')}
                  onChange={handleMarkdownPromptChange}
                >
                  {markdownOptions.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.title}
                    </option>
                  ))}
                </select>
              ) : null}
              <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
              <button
                type="button"
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-accent bg-oxlyc-paper px-2.5 text-caption font-medium text-oxlyc-accent shadow-oxlyc-sm hover:bg-oxlyc-ink-05 disabled:opacity-40"
                aria-label={t('generationCommon.textDocument.derivePromptNodes')}
                title={t('generationCommon.textDocument.derivePromptNodes')}
                disabled={markdownOptions.length === 0 || deriving}
                onClick={() => void derivePromptNodes()}
              >
                <IconSparkles size={16} stroke={1.8} aria-hidden="true" />
                {uiText('createInBulk')}</button>
              <button
                type="button"
                className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-oxlyc-sm border border-current bg-oxlyc-paper text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 disabled:opacity-40"
                aria-label={t('generationCommon.textDocument.refreshMarkdown')}
                title={markdownRefreshHint}
                disabled={refreshingMarkdown}
                onClick={() => void refreshLinkedMarkdown()}
              >
                <IconRefresh
                  size={16}
                  stroke={1.8}
                  className={refreshingMarkdown ? 'animate-spin' : undefined}
                  aria-hidden="true"
                />
              </button>
              </div>
            </div>
          </footer>
        ) : null}
      </div>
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
