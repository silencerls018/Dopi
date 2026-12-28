import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconAlertCircle, IconChevronDown, IconPlus, IconMusic, IconPlayerPlay, IconMaximize, IconAdjustmentsHorizontal } from '@tabler/icons-react'
import { lazyWithChunkBoundary } from '../../../ui/chunkBoundary'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { INLINE_COMPOSER_LAYOUT_VERSION, INLINE_COMPOSER_SIDE_OUTSET, inlineComposerHeight, inlinePromptMaxHeight, inlineReferenceDock } from './inlineComposerLayout'
import { inlineReferencePresentation } from './inlineReferencePresentation'
import { usesArchetypeMentionLabels } from './referenceNumbering'
import { useNodePromptMentions } from './useNodeDisplayPrompt'
import { AssetThumbnail } from '../../../media/AssetThumbnail'
import { GenerateActionIcon } from '../../../ui/animation/GenerateActionIcon'
import './nodeInlineComposer.css'
import { NodePromptReferenceRail, ReferenceDockToggle } from './NodePromptReferenceRail'
import { DeferredInteractionPanel } from './DeferredInteractionPanel'
import { parseGenerationVariantCount, type GenerationVariantCount } from './generationVariantCount'
import { SmartReferenceTrigger } from './SmartReferenceTrigger'
import { doubaoMediaNotices, inlineGenerationModes } from './inlineGenerationModes'
import { useComposerViewportPlacement } from './useComposerViewportPlacement'
import { inlineParameterPresentation } from './inlineParameterPresentation'
import ParameterSummaryContent from './ParameterSummaryContent'
import { getGenerationNodeCatalogKind, getGenerationNodeExecutionKind, getGenerationNodePromptPlaceholder } from '../model/generationNodeKinds'
import PromptDocumentPreview from '../../assets/PromptDocumentPreview'
import { NodeMentionScope } from './NodeMentionScope'
import { useCachedModelOptions } from '../../../config/useCachedModelOptions'
import { dedupeModelOptions } from '../../../config/modelIdentity'
import { translateDoubaoPickerLabel } from '../../../i18n/modelDisplayText'
import { useModelFavorites } from '../../common/modelFavorites'
import { applyLinkedImageAspect, buildAutomaticComposerModelPatch, needsAutomaticComposerModel, resolveComposerModelOption } from './composerModelSelection'
import { mediaResultRatio } from './aspectRatio'
import NodeParameterControls from './NodeParameterControls'
import { COMPACT_DETAILS_ZOOM } from '../components/canvasNodeLevelOfDetail'

const Editor = lazyWithChunkBoundary('节点生成面板', () => import('./NodeGenerationComposer'))
const EMPTY_REFERENCES: ReturnType<typeof inlineReferencePresentation> = []
export type InlineComposerIntent = 'prompt' | 'context' | 'expand' | 'references' | 'model' | 'mode' | 'parameters' | 'advanced' | 'quantity' | 'generate' | 'smart' | 'ratio' | 'resolution' | 'duration'

type Props = { node: GenerationCanvasNode; selected: boolean; pinned: boolean; visualSize: { width: number; height: number } }

/** Static presentation for inactive nodes; at most the single selected node owns
 * the rich prompt editor, model menus, project browser and their subscriptions. */
export default function NodeInlineComposer({ node, selected, pinned, visualSize }: Props): React.JSX.Element | null {
  const { t } = useTranslation()
  const isImage = getGenerationNodeExecutionKind(node.kind) === 'image'
  const modelOptions = useCachedModelOptions(getGenerationNodeCatalogKind(node.kind))
  const favorites = useModelFavorites()
  const modelOption = React.useMemo(() => resolveComposerModelOption(node, modelOptions, favorites), [node, modelOptions, favorites])
  // Older assets may still be decoding when the wire is released. Read the source once.
  const pendingRatio = useGenerationCanvasStore(state => {
    if (node.meta?.linkedImageAspectRatio !== 'pending' || node.result?.url) return null
    const edge = state.edges.find(item => item.target === node.id)
    const source = edge && state.nodes.find(item => item.id === edge.source)
    return source ? mediaResultRatio(source) : null
  })
  // Commit automatic defaults independently of selection. Both presentations and
  // generation then use the same saved model, including old turnaround nodes.
  React.useLayoutEffect(() => {
    if (!modelOption && !pendingRatio) return
    const state = useGenerationCanvasStore.getState()
    const latest = state.nodes.find(candidate => candidate.id === node.id)
    if (!latest) return
    let meta = latest.meta
    if (modelOption && needsAutomaticComposerModel(meta || {})) {
      meta = buildAutomaticComposerModelPatch(latest, modelOption, modelOptions, state.nodes, state.edges).meta
    }
    if (pendingRatio && meta?.linkedImageAspectRatio === 'pending') meta = { ...meta, linkedImageAspectRatio: pendingRatio }
    if (modelOption && meta?.linkedImageAspectRatio) meta = applyLinkedImageAspect({ ...latest, meta }, modelOption)
    if (meta !== latest.meta) state.updateNode(node.id, { meta }, { undo: false })
  }, [modelOption, modelOptions, node.id, node.meta?.pendingCharacterTurnaroundDefaults, node.meta?.linkedImageAspectRatio, pendingRatio])
  const { anchorRef: ref, canvasZoom, shiftX } = useComposerViewportPlacement({ node, visualSize, inline: pinned || !selected, sideOutset: INLINE_COMPOSER_SIDE_OUTSET })
  const [intent, setIntent] = React.useState<InlineComposerIntent | null>(null)
  const referenceDock = inlineReferenceDock(node)
  const quantity = parseGenerationVariantCount(String(node.meta?.generationVariantCount || 1))
  const setQuantity = React.useCallback((count: GenerationVariantCount) => {
    const store = useGenerationCanvasStore.getState()
    const latest = store.nodes.find((candidate) => candidate.id === node.id)
    if (latest) store.updateNode(node.id, { meta: { ...latest.meta, generationVariantCount: count } })
  }, [node.id])
  // Subscribe to a detail tier, not every zoom/offset update. Keep the node itself
  // mounted so previews, connection handles and an in-progress drag survive zooming.
  const compact = useGenerationCanvasStore(state => pinned && !selected && state.canvasZoom < COMPACT_DETAILS_ZOOM)
  const showDetails = !compact && (pinned || selected)
  const numberedPanel = showDetails && usesArchetypeMentionLabels(node)
  const fills = useGenerationCanvasStore(state => !showDetails || numberedPanel ? EMPTY_REFERENCES : inlineReferencePresentation(node, state.nodes, state.edges))
  // 参考编号的真相源（面板/文本框/请求同源）。有档案口径的节点用它 —— chip 与画布上的
  // @图1 于是同一种写法；没有档案口径时它为空，落回下面那段旧算法（其余档案行为一字不变）。
  const mentions = useNodePromptMentions(numberedPanel ? node : undefined)
  const references = React.useMemo(() => {
    if (mentions.length) return mentions
    const counts = { image: 0, video: 0, audio: 0 }
    return fills.flatMap(fill => {
      const url = fill.mentionUrl || fill.url
      return url ? [{ url, kind: fill.kind, index: ++counts[fill.kind] }] : []
    })
  }, [fills, mentions])
  const activate = (next: InlineComposerIntent) => {
    setIntent(next)
    useGenerationCanvasStore.getState().selectNode(node.id)
  }
  React.useLayoutEffect(() => {
    if (!pinned || !selected || !ref.current) return
    const element = ref.current
    const observer = new ResizeObserver(() => {
      const height = Math.ceil(element.offsetHeight)
      if (height < 120 || height > 440) return
      const state = useGenerationCanvasStore.getState()
      const current = state.nodes.find(item => item.id === node.id)
      if (!current || current.meta?.inlineComposerReferenceDock === referenceDock && current.meta?.inlineComposerLayoutVersion === INLINE_COMPOSER_LAYOUT_VERSION && current.meta?.inlineComposerHeight === height && current.meta?.inlineComposerWidth === visualSize.width && current.meta?.inlineComposerMediaHeight === visualSize.height && current.meta?.inlineComposerPromptLength === (current.prompt || '').length) return
      // Presentation measurement must not create an undo step, audit event or save.
      useGenerationCanvasStore.setState(state => ({ nodes: state.nodes.map(item => item.id === node.id
        ? { ...item, meta: { ...item.meta, inlineComposerReferenceDock: referenceDock, inlineComposerLayoutVersion: INLINE_COMPOSER_LAYOUT_VERSION, inlineComposerHeight: height, inlineComposerWidth: visualSize.width, inlineComposerMediaHeight: visualSize.height, inlineComposerPromptLength: (item.prompt || '').length } }
        : item) }))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [node.id, pinned, selected, ref, referenceDock, visualSize.width, visualSize.height])
  if (!pinned && !selected) return null
  if (compact) return <div className="node-inline-composer" data-inline-composer="true" data-composer-pinned="true"
    data-composer-detail="compact" aria-hidden="true" style={{ height: inlineComposerHeight(node, visualSize), pointerEvents: 'none' }} />
  const { billingWarning, actualModel, aspectMismatch, referenceMismatch } = doubaoMediaNotices(node)
  const notices = <>
    {billingWarning || actualModel || aspectMismatch || referenceMismatch ? <div className="node-inline-composer__doubao-notices" role="status">
      {referenceMismatch ? <span className="flex items-start gap-1">
        <IconAlertCircle aria-hidden size={16} className="shrink-0 text-oxlyc-warning" />
        {t('generationCommon.parameters.doubaoReferenceMismatch')}
      </span> : null}
      {billingWarning ? <span className="flex items-start gap-1">
        <IconAlertCircle aria-hidden size={16} className="shrink-0 text-oxlyc-warning" />
        {t('generationCommon.parameters.doubaoEditBilling')}
      </span> : null}
      {actualModel ? <span className="font-medium">{node.result?.provenance?.provider === 'doubao-native-video'
        ? t('generationCommon.parameters.doubaoVideoReport', { requested: node.result.provenance.params?.requestedModelName, model: actualModel })
        : t('generationCommon.parameters.doubaoActualModel', { model: actualModel })}</span> : null}
      {aspectMismatch ? <span className="flex items-start gap-1">
        <IconAlertCircle aria-hidden size={16} className="shrink-0 text-oxlyc-warning" />
        {t('generationCommon.parameters.doubaoAspectMismatch', aspectMismatch)}
      </span> : null}
    </div> : null}
    {['flova', 'seko'].includes(String(node.meta?.modelVendor || '')) ? <p className="px-3 py-1 text-micro text-oxlyc-ink-60" data-creative-workflow-hint>{t(`settings.creativeMedia.${node.meta?.modelVendor === 'seko' ? 'canvasSeko' : 'canvasFlova'}`)}</p> : null}
  </>
  const staticBody = (() => {
    const label = modelOption ? dedupeModelOptions([modelOption])[0]?.label || modelOption.label : t('generationCommon.parameters.selectModel')
    const modelLabel = translateDoubaoPickerLabel(label)
    const modes = inlineGenerationModes(node)
    const automaticReferences = Boolean(modes?.archetype.automaticReferenceModeId)
    const mode = modes?.choices.find(choice => choice.id === modes.activeId)
    const parameters = modelOption ? inlineParameterPresentation(node) : {
      parts: [], audio: undefined, nativeCount: undefined, advanced: false,
    }
    const summaryParts = [...parameters.parts, t('generationCommon.parameters.countShort', { count: parameters.nativeCount || quantity })]
    const summaryTitle = [...summaryParts, ...(parameters.audio === undefined ? [] : [t(`generationCommon.parameters.${parameters.audio ? 'audioOn' : 'audioOff'}`)])].join(' · ')
    return <div className="node-inline-composer__idle">
      <div className="node-inline-composer__card" data-inline-reference-dock={referenceDock}>
        <div className="node-inline-composer__prompt-shell">
        <div role="textbox" aria-readonly="true" tabIndex={0} className="node-inline-composer__prompt-preview" aria-label={t('generationCommon.composer.prompt')}
          data-canvas-text-scroll="true"
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); activate('prompt') } }}
          onDoubleClickCapture={event => { event.preventDefault(); event.stopPropagation(); activate('expand') }}
          onClick={() => activate('prompt')} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); activate('context') }}>
          <NodeMentionScope node={node} references={references}>
            <PromptDocumentPreview value={node.prompt || ''} references={references} placeholder={getGenerationNodePromptPlaceholder(node.kind)} />
          </NodeMentionScope>
        </div>
        </div>
        <div className="node-inline-composer__references">
          <NodePromptReferenceRail orientation={referenceDock === 'left' ? 'vertical' : 'horizontal'} toggle={<ReferenceDockToggle node={node} />}>
          {/* 档案级参考口径（6home）：折叠态与展开态**画同一套参考栏**——同顺序、同编号、同图标、同「+」位置。
              此前折叠态是这里自绘的一条（无编号、+ 在最前），展开态是 AssetReference（带徽标、+ 在组尾），
              同一个节点于是有两种显示（2026-11-01 用户反馈）。只读渲染：不弹选择器、不许删/拖，
              点一下即激活编辑器。其余档案仍是原来的自绘预览（行为一字不变）。 */}
          {numberedPanel
            ? <NodeParameterControls node={node} section="references" inline readOnly onReferenceActivate={() => activate('references')} />
            : <div className="node-inline-composer__array-row">
          {!isImage || fills.length > 0 || mode?.id === 'i2i' || automaticReferences ? <button type="button" className="node-inline-composer__add" aria-label={t('assetLibrary.addReference')} onClick={() => activate('references')}><IconPlus size={19} /></button> : null}
          <div className="node-inline-composer__reference-strip" data-canvas-horizontal-content="true">
            {fills.map((fill, index) => <button key={`${fill.url}-${index}`} type="button" className="node-inline-composer__thumbnail" aria-label={`${fill.label} ${index + 1}`} onClick={() => activate('references')}>
              {fill.url && fill.kind === 'image' ? <AssetThumbnail url={fill.url} kind="image" /> : fill.kind === 'audio' ? <IconMusic size={16} /> : fill.kind === 'video' ? <IconPlayerPlay size={16} /> : <span>{index + 1}</span>}
            </button>)}
          </div>
          </div>}
          </NodePromptReferenceRail>
        </div>
        <div className="node-inline-composer__action-row">
          <div className={`node-inline-composer__tools${node.kind === 'video' ? ' node-inline-composer__tools--stacked' : ''}`}>
            <button type="button" data-inline-expand className="node-inline-composer__icon-button node-inline-composer__expand" aria-label={t('generationCommon.composer.expandPrompt')} title={t('generationCommon.composer.expandPrompt')} onClick={() => activate('expand')}><IconMaximize size={18} /></button>
            {node.kind === 'video' ? <SmartReferenceTrigger node={node} compact onClick={() => activate('smart')} /> : null}
          </div>
          <div className="node-inline-composer__run-controls">
            <button type="button" aria-label={t('generationCommon.composer.generateAsset')} disabled={node.status === 'running' || node.status === 'queued'} onClick={() => activate('generate')}><GenerateActionIcon media={node.kind === 'video' ? 'video' : 'image'} enabled={false} size={20} /></button>
          </div>
        </div>
      </div>
      <div className="node-inline-composer__parameters">
        <button type="button" className="node-inline-composer__model" title={modelLabel} onClick={() => activate('model')}><span>{modelLabel}</span><IconChevronDown size={12} /></button>
        {mode && (isImage || automaticReferences) ? <span className="node-inline-composer__mode" title={mode.hint}>{mode.vendorTerm}</span> : mode ? <button type="button" className="node-inline-composer__mode" aria-label={t('generationCommon.parameters.generationMode')} title={mode.hint} onClick={() => activate('mode')}><span>{mode.vendorTerm}</span><IconChevronDown size={12} /></button> : null}
        <button type="button" className="node-inline-composer__summary" data-inline-summary aria-label={t('generationCommon.parameters.generationParameters')} title={summaryTitle} aria-haspopup="dialog" onClick={() => activate('parameters')}><ParameterSummaryContent parts={summaryParts} audio={parameters.audio} /></button>
        {isImage || parameters.advanced ? <button type="button" className="node-inline-composer__advanced" data-inline-advanced aria-label={t('generationCommon.parameters.advancedSettings')} title={t('generationCommon.parameters.advancedSettings')} aria-haspopup="dialog" onClick={() => activate('advanced')}><IconAdjustmentsHorizontal size={16} aria-hidden /></button> : null}
      </div>
    </div>
  })()
  return <div ref={ref} className={`node-inline-composer${node.kind === 'video' ? ' node-inline-composer--video' : ''}${pinned ? '' : ' node-inline-composer--floating group-data-[dragging=true]/canvas:invisible'}`} data-inline-composer="true" data-composer-pinned={pinned}
    style={{
      '--inline-prompt-max-height': `${inlinePromptMaxHeight(pinned ? visualSize : { width: 600, height: 280 }, node.kind)}px`,
      // Floating panels compensate as a whole; pinned panels share the canvas scale.
      ...(!pinned ? { width: `min(600px, var(--composer-available-width, calc(100vw - ${24 + INLINE_COMPOSER_SIDE_OUTSET * 2}px)))`, transform: `scale(${1 / Math.max(canvasZoom, 0.01)}) translate(-50%, 8px) translateX(${shiftX}px)`, transformOrigin: '0 0' } : {}),
    } as React.CSSProperties}
    onPointerDown={(event) => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
    {selected ? <React.Suspense fallback={staticBody}><DeferredInteractionPanel fallback={staticBody}>
      <Editor node={node} visualSize={visualSize} inline notices={notices} intent={intent} onIntentHandled={() => setIntent(null)} inlineQuantity={quantity} onInlineQuantityChange={setQuantity} />
    </DeferredInteractionPanel></React.Suspense> : staticBody}
    {notices}
  </div>
}
