import { uiText } from '../../../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconRefresh, IconSparkles } from '../../../../vendor/tablerIcons'
import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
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

/** Only linked Markdown files need model catalogs and batch-generation settings.
 * Keep the in-flight operations above the preview / fullscreen portal boundary. */
export function useMarkdownDocumentFooter(node: GenerationCanvasNode, setExpanded: (open: boolean) => void): React.JSX.Element {
  const { t } = useTranslation()
  const { updateNode } = useGenerationCanvasStore.getState()
  const [refreshingMarkdown, setRefreshingMarkdown] = React.useState(false)
  const imageModelOptions = useGenerationModelOptions('image')
  const videoModelOptions = useGenerationModelOptions('video')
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
    () => markdownBatchAspectSettings(batchNodeKind, batchModelOption, node.meta?.markdownBatchAspectRatio),
    [batchNodeKind, batchModelOption, node.meta?.markdownBatchAspectRatio],
  )
  const batchModelSelectValue = batchModelOption ? `${batchModelVendor}\u001f${batchModelValue}` : ''
  const resolutionOptions = React.useMemo(() => {
    if (batchNodeKind !== 'video' || !batchModelOption) return []
    const controls = resolveRenderedControls(batchModelOption, {}, false, true)
    return markdownResolutionTiers.filter((tier) => markdownResolutionPatch(controls, tier))
  }, [batchModelOption, batchNodeKind])
  const batchResolution = resolutionOptions.find((tier) => tier === node.meta?.markdownBatchVideoResolution) || ''
  const parsedMarkdownOptions = React.useMemo(
    () => parseLinkedMarkdownPrompts(node.prompt || ''),
    [node.prompt],
  )
  React.useEffect(() => {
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
    [node.id, updateNode, batchNodeKind, batchModelValue, applyBatchSettings, setExpanded],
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

  return (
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
  )
}
