import React from 'react'
import { createPortal } from 'react-dom'
import { IconAlertCircle, IconLibrary, IconPhoto, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../../desktop/bridge'
import { imageCopyMap } from '../../../../electron/shared/drama/imageReferenceCopies'
import { isBlockingReference, verifiedReferenceIntent } from './referenceFileChoices'
import { isAssetCategory } from '../../assets/categorySource'
import { SmartReferenceTrigger } from './SmartReferenceTrigger'
import { toast } from '../../../ui/toast'
import { applyMagicReferences } from './applyMagicReferences'
import { AssetChoiceThumbnail } from '../../assets/AssetHoverPreview'
import { AssetPreviewButton } from '../../assets/AssetPreviewButton'
import type { AssetRef } from '../../assets/assetTypes'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { archetypeForNode } from '../agent/referenceEdgeCapability'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import { manualReferenceIntents } from './manualMagicReferences'
import { manualLinkCandidate, missingReferenceIssue, offersReferenceChoice, referenceIssueName, unusedBlockingFrame, type ReferenceIssue } from './manualReferenceReport'
import { DRAMA_OPEN_EVENT } from '../../../../electron/shared/dramaAnalysisTool'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import {
  buildProjectReferenceCandidates,
  hasMagicReferenceSyntax,
  type MagicReferenceIntent,
  type ProjectReferenceCandidate,
} from './magicReferenceLinks'

type Props = {
  node: GenerationCanvasNode
  assets: readonly AssetRef[]
  assetsLoading?: boolean
  sceneLooks?: SceneCharacterLooks
  compact?: boolean
  expanded?: boolean
  onChooseModel?: () => void
}

function candidateLocation(candidate: ProjectReferenceCandidate, source: string): string {
  try {
    const file = typeof candidate.node.meta?.fileName === 'string' ? candidate.node.meta.fileName.trim()
      : decodeURIComponent(new URL(candidate.url).pathname.split('/').pop() || '')
    // A canvas import can retain the library's content hash as its original filename.
    if (/^(?:[a-f0-9]{64}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})(?:\.[a-z0-9]+)?$/i.test(file)) return source
    return file && file !== candidate.title ? source + ' · ' + file : source
  } catch {
    return source
  }
}

type LinkReport = { choices: MagicReferenceIntent[]; issues: ReferenceIssue[]; linked: Map<string, string>; copies?: ReadonlyMap<string, string> }

// A background update can turn a plain @name into a URL chip while the picker is open.
function sameChoice(open: MagicReferenceIntent, live: MagicReferenceIntent): boolean {
  return open.key === live.key || (!open.structured && live.structured && open.name === live.name &&
    open.candidates.some(candidate => live.candidates.some(row => row.key === candidate.key)))
}

export function MagicReferenceButton({ node, assets, assetsLoading = false, compact = false, expanded, sceneLooks, onChooseModel }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  const [request, setRequest] = React.useState<{ projectId: string; canvasId: string; nodeId: string } | null>(null)
  const [report, setReport] = React.useState<LinkReport | null>(null)
  const [comparing, setComparing] = React.useState(false)
  const comparison = React.useRef<symbol | null>(null)
  const open = report !== null
  const nodes = useGenerationCanvasStore(state => open ? state.nodes : null)
  const edges = useGenerationCanvasStore(state => open ? state.edges : null)
  const projectId = useProjectCanvasStore((state) => state.projectId)
  const activeCanvasId = useProjectCanvasStore((state) => state.activeCanvasId)
  const canvases = useProjectCanvasStore(state => open ? state.canvases : null)
  const projectAssets = React.useMemo(() => assets.flatMap((asset) => {
    if (asset.origin.source !== 'project' || asset.origin.projectId !== projectId || !asset.renderUrl) return []
    return [{ id: asset.id, name: asset.name, relativePath: asset.origin.relativePath, semanticTag: asset.semanticTag,
      url: asset.renderUrl, thumbUrl: asset.thumbUrl, kind: asset.kind, dramaAsset: asset.dramaAsset }]
  }), [assets, projectId])
  const readIntents = React.useCallback((live: GenerationCanvasNode, currentNodes: GenerationCanvasNode[], currentEdges: GenerationCanvasEdge[], entries: ProjectGenerationCanvasEntry[]) =>
    manualReferenceIntents(live, currentNodes, currentEdges, buildProjectReferenceCandidates({
      projectId, activeCanvasId, currentNodes, canvases: entries, targetNodeId: live.id, projectAssets, purpose: 'manualLink',
      projectAssetsLabel: t('generationCommon.composer.magicReferenceProjectAssets'),
    }), sceneLooks, projectId, activeCanvasId, entries), [activeCanvasId, projectAssets, projectId, t, sceneLooks])
  const liveTarget = React.useCallback(() => {
    const owner = useProjectCanvasStore.getState()
    if (owner.projectId !== projectId || owner.activeCanvasId !== activeCanvasId) return
    const graph = useGenerationCanvasStore.getState()
    const live = graph.nodes.find(item => item.id === node.id)
    if (live && !live.locked) return { live, nodes: graph.nodes, edges: graph.edges, canvases: owner.canvases }
  }, [projectId, activeCanvasId, node.id])
  React.useEffect(() => {
    setReport(null)
    setComparing(false)
    return () => { comparison.current = null }
  }, [activeCanvasId, projectId, node.id])
  const hasSyntax = hasMagicReferenceSyntax(node.prompt || '')

  // The canvas can resize independently of the window when side panels move.
  const [, reposition] = React.useReducer((revision: number) => revision + 1, 0)
  React.useLayoutEffect(() => {
    if (!expanded || !open) return
    const editor = buttonRef.current?.closest('[data-expanded-node-prompt]')
    if (!editor) return
    const observer = new ResizeObserver(reposition)
    observer.observe(editor)
    const panel = editor.querySelector('.expanded-prompt')
    if (panel) observer.observe(panel)
    window.addEventListener('resize', reposition)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', reposition)
    }
  }, [expanded, open])

  React.useEffect(() => {
    if (!open) return undefined
    const close = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-magic-reference-popover="true"]')) return
      if (target instanceof Node && buttonRef.current?.contains(target)) return
      setReport(null)
    }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setReport(null) }
    window.addEventListener('pointerdown', close, true)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('pointerdown', close, true)
      window.removeEventListener('keydown', escape)
    }
  }, [open])

  const connect = React.useCallback(async () => {
    const current = liveTarget()
    if (!current) return
    let intents = readIntents(current.live, current.nodes, current.edges, current.canvases)
    if (!intents.length) {
      toast(t(hasMagicReferenceSyntax(current.live.prompt || '')
        ? 'generationCommon.composer.magicReferenceNoMatches' : 'generationCommon.composer.magicReferenceNoMentions'), 'info')
      return
    }
    const urls = new Set(intents.flatMap(intent => intent.candidates.length < 2 ? [] :
      intent.candidates.filter(row => row.assetKind === 'image').map(row => row.url)))
    let copies: ReadonlyMap<string, string> | undefined
    if (urls.size > 1) {
      const ticket = Symbol()
      comparison.current = ticket
      setComparing(true)
      copies = await imageCopyMap(projectId, [...urls], getDesktopBridge()?.assets?.identicalProjectImages)
      if (comparison.current !== ticket) return
      setComparing(false)
      const fresh = liveTarget()
      if (!fresh) return
      // Never apply offsets or edges from a prompt that changed while the files were being checked.
      intents = readIntents(fresh.live, fresh.nodes, fresh.edges, fresh.canvases)
        .map(intent => verifiedReferenceIntent(intent, copies))
    }
    const unique = intents.flatMap(intent => {
      if (offersReferenceChoice(intent)) return []
      const candidate = manualLinkCandidate(intent)
      return candidate && intent.occurrences.length ? [{ ...intent, candidates: [candidate] }] : []
    })
    const choices = intents.filter(offersReferenceChoice)
    const missing = intents.filter(intent => !intent.candidates.length).map(intent => missingReferenceIssue(intent, projectId))
    const result = applyMagicReferences(node.id, unique)
    const issues = [...missing, ...result.failures]
    if (choices.length || issues.length) {
      const failed = new Set(issues.map(issue => issue.intent.key))
      const linked = new Map<string, string>()
      for (const intent of intents) {
        if (intent.connectedKey && intent.url && !failed.has(intent.key)) linked.set(intent.key, intent.url)
      }
      for (const intent of unique) {
        if (!failed.has(intent.key)) linked.set(intent.key, intent.candidates[0].url)
      }
      setReport({ choices, issues, linked, copies })
    } else if (result.connected) {
      toast(t('generationCommon.composer.magicReferenceConnected', { count: result.connected }), 'success')
    } else if (result.already || intents.every(intent => intent.connectedKey)) {
      toast(t('generationCommon.composer.magicReferenceAlreadyLinked'), 'info')
    }
  }, [node.id, liveTarget, readIntents, projectId, t])

  React.useEffect(() => {
    if (!request) return
    if (request.projectId === projectId && request.canvasId === activeCanvasId && request.nodeId === node.id && !node.locked) {
      if (assetsLoading) return
      connect()
    }
    setRequest(null)
  }, [request, projectId, activeCanvasId, assetsLoading, node.id, node.locked, connect])

  const chooseCandidate = React.useCallback((intent: MagicReferenceIntent, candidate: ProjectReferenceCandidate, replaceFrameUrl?: string): void => {
    const current = liveTarget()
    if (!current) return
    const refreshed = readIntents(current.live, current.nodes, current.edges, current.canvases).find(item => sameChoice(intent, item))
    const selected = refreshed?.candidates.find(item => item.key === candidate.key)
    const canReplace = !replaceFrameUrl || (refreshed && !refreshed.structured && !refreshed.url &&
      manualLinkCandidate(refreshed)?.key === candidate.key && selected?.approvedBaseCardId === candidate.approvedBaseCardId &&
      unusedBlockingFrame(current.live, current.nodes, current.edges, activeCanvasId) === replaceFrameUrl)
    const result = refreshed && selected && canReplace
      ? applyMagicReferences(node.id, [{ ...refreshed, candidates: [selected] }], { replaceFrameUrl }) : undefined
    const success = Boolean(result?.connected || result?.already)
    setReport(previous => {
      if (!previous) return null
      const original = previous.choices.find(item => sameChoice(item, intent)) ?? intent
      const issues = previous.issues.filter(issue => !sameChoice(issue.intent, intent))
      const linked = new Map(previous.linked)
      let choices = previous.choices
      if (success) {
        choices = choices.filter(item => item !== original)
        if (replaceFrameUrl) for (const [key, url] of linked) if (url === replaceFrameUrl) linked.delete(key)
        linked.set(original.key, candidate.url)
      } else {
        issues.push(result?.failures[0] ?? { intent: original, reason: 'unavailable' })
      }
      return choices.length || issues.length ? { ...previous, choices, issues, linked } : null
    })
    if (success) toast(t('generationCommon.composer.magicReferenceConnected', { count: 1 }), 'success')
  }, [liveTarget, readIntents, node.id, activeCanvasId, t])

  const removeExtra = (intent: MagicReferenceIntent) => {
    const current = liveTarget()
    if (!current || !intent.extraVersion) return
    const match = readIntents(current.live, current.nodes, current.edges, current.canvases)
      .find(row => row.key === intent.key && row.extraVersion?.cardId === intent.extraVersion?.cardId)
    const urls = current.live.meta?.referenceImageUrls
    if (!match?.url || !Array.isArray(urls)) return
    useGenerationCanvasStore.getState().updateNode(node.id, {
      meta: { ...current.live.meta, referenceImageUrls: urls.filter(url => url !== match.url) },
    })
    setReport(previous => {
      if (!previous) return null
      const choices = previous.choices.filter(item => item.key !== match.key)
      const linked = new Map(previous.linked)
      linked.delete(match.key)
      return choices.length || previous.issues.length ? { ...previous, choices, linked } : null
    })
  }

  const rect = open ? buttonRef.current?.getBoundingClientRect() : undefined
  const above = rect && window.innerHeight - rect.bottom < 340 && rect.top > window.innerHeight - rect.bottom
  const choices = React.useMemo(() => nodes && edges && canvases && report?.choices.length && !node.locked ? readIntents(node, nodes, edges, canvases)
    .filter(item => report.choices.some(open => sameChoice(open, item)))
    .map(intent => verifiedReferenceIntent(intent, report.copies)) : [], [nodes, edges, canvases, node, readIntents, report])
  const pending = report && new Set([
    ...report.issues.map(issue => issue.intent.key),
    ...report.choices.filter(item => !report.linked.has(item.key)).map(item => item.key),
  ]).size
  const unsupportedModel = report?.issues.some(issue => issue.reason === 'unsupported') && archetypeForNode(node)
  const textOnlyVideo = unsupportedModel && unsupportedModel.kind === 'video' &&
    unsupportedModel.modes.every(mode => mode.intent === 'text' && !mode.slots.length)
  const imageLimitReached = node.kind === 'video' && report?.issues.some(issue =>
    issue.reason === 'full' && issue.intent.candidates[0]?.assetKind === 'image')
  const unusedFrame = imageLimitReached && nodes && edges ? unusedBlockingFrame(node, nodes, edges, activeCanvasId) : undefined
  const candidates = choices.filter(item => !item.extraVersion)
  const issueActions = report && <>
    {(textOnlyVideo || (imageLimitReached && onChooseModel)) && <footer className="shrink-0 border-t border-oxlyc-line-soft px-3 py-2.5 text-caption">
      {textOnlyVideo && <p>{t('generationCommon.composer.magicReferenceTextOnlyVideo', { model: node.meta?.modelLabel || unsupportedModel.label })}</p>}
      {onChooseModel && <button type="button" className="mt-1.5 text-oxlyc-accent hover:underline"
        onClick={() => { setReport(null); onChooseModel() }}>{t('generationCommon.composer.magicReferenceChangeVideoModel')}</button>}
    </footer>}
    {report.issues.some(issue => issue.reason === 'card' || issue.reason === 'notApproved') && <footer className="shrink-0 border-t border-oxlyc-line-soft p-2">
      <button type="button" className="inline-flex items-center gap-1.5 rounded-oxlyc-sm px-2 py-1 text-caption text-oxlyc-accent hover:bg-oxlyc-accent-soft"
        onClick={() => {
          setReport(null)
          window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId } }))
        }}><IconLibrary size={15} />{t('generationCommon.composer.magicReferenceOpenLibrary')}</button>
    </footer>}
  </>
  const popover = report && (choices.length > 0 || report.issues.length > 0) && rect && typeof document !== 'undefined'
    ? createPortal(
        <div
          data-magic-reference-popover="true"
          data-canvas-keyboard-lock="true"
          role="dialog"
          aria-label={t('generationCommon.composer.magicReferenceResult')}
          className="fixed z-[140] flex max-h-[calc(100vh-24px)] w-[320px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper/95 shadow-oxlyc-lg backdrop-blur-[16px]"
          style={{
            left: Math.max(12, Math.min(rect.left, window.innerWidth - 332)),
            ...(above ? { bottom: window.innerHeight - rect.top + 6, maxHeight: Math.max(0, rect.top - 18) }
              : { top: rect.bottom + 6, maxHeight: Math.max(0, window.innerHeight - rect.bottom - 18) }),
          }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-oxlyc-line-soft px-3 py-2.5">
            <div>
              <div className="text-body-sm font-semibold text-oxlyc-ink">{t(candidates.length ? 'generationCommon.composer.magicReferenceAmbiguous' : 'generationCommon.composer.magicReferenceResult')}</div>
              {(report.issues.length > 0 || candidates.some(item => !item.candidates.some(row => row.roleLook))) &&
              <div className="mt-0.5 text-micro text-oxlyc-ink-60">{report.issues.length
                ? t('generationCommon.composer.magicReferenceSummary', { linked: new Set(report.linked.values()).size, pending })
                : t('generationCommon.composer.magicReferenceAmbiguousHint')}</div>}
            </div>
            <button type="button" aria-label={t('common.close')} className="grid size-7 place-items-center rounded-full text-oxlyc-ink-45 hover:bg-oxlyc-ink-05" onClick={() => setReport(null)}>
              <IconX size={15} />
            </button>
          </header>
          <div data-asset-browser-scroll className="min-h-0 max-h-[280px] overflow-y-auto p-2">
            {candidates.map((intent) => (
              <section key={intent.key} className="mb-2 last:mb-0">
                <div className="px-1 pb-1 text-caption font-medium text-oxlyc-ink">@{intent.name}</div>
                {intent.offerApprovedReplacement &&
                  <p className="px-1 pb-2 text-micro text-oxlyc-ink-60">{t('generationCommon.composer.magicReferenceReplaceImport')}</p>}
                {intent.localCardReplacement && <p className="px-1 pb-2 text-micro text-oxlyc-ink-60">{t('generationCommon.composer.magicReferenceLocalCardReplacement')}</p>}
                {!intent.structured && intent.sceneLook === 'choose' && isBlockingReference(intent.name) ?
                  <p className="px-1 pb-2 text-micro text-oxlyc-ink-60">{t('generationCommon.composer.magicReferenceConfirmBlocking')}</p> :
                  !intent.structured && !intent.connectedKey && intent.candidates.length > 1 && intent.candidates.every(row => row.currentCanvas && !row.roleLook) &&
                  <p className="px-1 pb-2 text-micro text-oxlyc-ink-60">{t('generationCommon.composer.magicReferenceDuplicateName')}</p>}
                <div className="grid grid-cols-1 gap-1">
                  {intent.candidates.map((candidate) => {
                    const media = { name: candidate.title, renderUrl: candidate.url, kind: candidate.assetKind, thumbUrl: candidate.node.result?.thumbnailUrl }
                    const connected = candidate.key === intent.connectedKey
                    const category = candidate.node.categoryId || 'shots'
                    const source = candidate.currentCanvas && (isAssetCategory(category) || category === 'shots')
                      ? t(`libraries.sidebar.builtinCategory.${category}` as 'libraries.sidebar.builtinCategory.shots')
                      : candidate.publishedCardId || candidate.node.meta?.dramaAssetId
                      ? t('generationCommon.composer.magicReferenceDramaLibrary')
                      : candidate.currentCanvas ? t('generationCommon.composer.magicReferenceCurrentCanvas') : candidate.canvasName
                    const location = candidate.roleLook?.sceneIds.join(' · ') || candidateLocation(candidate, source)
                    return <AssetPreviewButton
                      key={candidate.key}
                      media={media}
                      aria-pressed={connected}
                      className="flex min-w-0 w-full items-center gap-2 rounded-oxlyc-sm border border-transparent p-1.5 text-left hover:border-oxlyc-accent/40 hover:bg-oxlyc-accent-soft"
                      onClick={() => chooseCandidate(intent, candidate)}
                    >
                      <AssetChoiceThumbnail media={media} className="size-10 shrink-0 rounded-oxlyc-sm object-cover" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-caption font-medium text-oxlyc-ink">{candidate.title}</span>
                        <span className="block truncate text-micro text-oxlyc-ink-45" title={location}>{location}</span>
                      </span>
                      {connected || candidate.approvedBaseCardId ? <span className="shrink-0 text-micro text-oxlyc-accent">
                        {connected ? t('generationCommon.composer.magicReferenceCurrent')
                          : candidate.roleLook?.recommended ? t('generationCommon.composer.magicReferenceScenePick')
                          : candidate.roleLook?.current ? t('generationCommon.composer.magicReferenceSceneApproved')
                          : t('generationCommon.composer.magicReferenceApproved')}
                      </span> : null}
                      {candidate.assetKind === 'image' ? <IconPhoto size={15} className="text-oxlyc-ink-35" /> : null}
                    </AssetPreviewButton>
                  })}
                </div>
              </section>
            ))}
            {choices.filter(item => item.extraVersion).map(intent => (
              <section key={intent.key} className="flex items-start gap-2 border-b border-oxlyc-line-soft px-1 py-2 last:border-0">
                <AssetChoiceThumbnail media={{ name: intent.name, renderUrl: intent.url!, kind: 'image' }}
                  className="size-10 shrink-0 rounded-oxlyc-sm object-cover" />
                <div className="min-w-0">
                  <div className="break-words text-caption font-medium text-oxlyc-ink">{intent.name}</div>
                  <div className="text-micro text-oxlyc-ink-60">{t('generationCommon.composer.magicReferenceExtraVersion', { index: intent.extraVersion!.index })}</div>
                  <button type="button" className="mt-1 text-caption text-oxlyc-accent hover:underline" onClick={() => removeExtra(intent)}>
                    {t('generationCommon.composer.magicReferenceRemoveExtra')}
                  </button>
                </div>
              </section>
            ))}
            {report.issues.length > 0 && <aside
              data-reference-issues
              className={choices.length ? 'mt-2 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05 px-2' : undefined}
            >
              {choices.length > 0 && <h3 className="px-1 pt-2 text-caption font-semibold text-oxlyc-ink">
                {t('generationCommon.composer.magicReferenceWarnings', { count: report.issues.length })}
              </h3>}
              {report.issues.map(({ intent, reason, singleImageTitle }) => (
                <div key={intent.key} data-reference-issue={reason} className="flex gap-2 border-b border-oxlyc-line-soft px-1 py-2 last:border-0">
                  <IconAlertCircle size={15} className="mt-0.5 shrink-0 text-oxlyc-warning" />
                  <div className="min-w-0">
                    <div className="break-words text-caption font-medium text-oxlyc-ink">
                      {referenceIssueName(intent) || t('generationCommon.composer.magicReferenceUnnamed')}
                      {reason === 'full' && intent.candidates[0]?.approvedBaseCardId &&
                        <span className="ml-2 text-micro text-oxlyc-ink-60">{t('generationCommon.composer.magicReferenceApprovedFound')}</span>}
                    </div>
                    {unusedFrame && singleImageTitle && !intent.structured && !intent.url && intent.candidates[0]?.approvedBaseCardId ?
                      <div className="mt-0.5 text-micro text-oxlyc-ink-60">
                        {t('generationCommon.composer.magicReferenceOldFrame', { name: singleImageTitle })}
                        <button type="button" className="mt-1.5 block text-caption text-oxlyc-accent hover:underline"
                          onClick={() => chooseCandidate(intent, intent.candidates[0], unusedFrame)}>
                          {t('generationCommon.composer.magicReferenceReplaceFrame')}
                        </button>
                      </div> :
                    <div className="mt-0.5 break-words text-micro text-oxlyc-ink-60">{singleImageTitle
                      ? t('generationCommon.composer.magicReferenceSingleImageFull', { name: singleImageTitle })
                      : reason === 'unsupported' && textOnlyVideo
                      ? t('generationCommon.composer.magicReferenceFound')
                      : t(`generationCommon.composer.magicReferenceIssue.${reason}`)}</div>}
                  </div>
                </div>
              ))}
              {choices.length > 0 && issueActions}
            </aside>}
          </div>
          {!choices.length && issueActions}
        </div>,
        document.body,
      )
    : null

  return (
    <span className="relative inline-flex">
      <SmartReferenceTrigger
        node={node}
        buttonRef={buttonRef}
        compact={compact}
        expanded={expanded}
        busy={request !== null || comparing}
        animated
        aria-haspopup="dialog"
        aria-expanded={Boolean(popover)}
        data-has-mentions={hasSyntax ? 'true' : 'false'}
        disabled={request !== null || comparing || node.locked}
        onClick={(event) => {
          event.stopPropagation()
          setReport(null)
          if (assetsLoading) setRequest({ projectId, canvasId: activeCanvasId, nodeId: node.id })
          else connect()
        }}
      />
      {popover}
    </span>
  )
}
