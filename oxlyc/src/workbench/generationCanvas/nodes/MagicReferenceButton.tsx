import React from 'react'
import { createPortal } from 'react-dom'
import { IconPhoto, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { SmartReferenceTrigger } from './SmartReferenceTrigger'
import { toast } from '../../../ui/toast'
import { applyMagicReferences, uniqueLocalReference } from './applyMagicReferences'
import { AssetChoiceThumbnail, AssetPreviewButton } from '../../assets/AssetHoverPreview'
import type { AssetRef } from '../../assets/assetTypes'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import { manualReferenceIntents } from './manualMagicReferences'
import { isBlockingReference } from './referenceFileChoices'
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
}

function candidateLocation(candidate: ProjectReferenceCandidate): string {
  try {
    const file = typeof candidate.node.meta?.fileName === 'string' ? candidate.node.meta.fileName
      : decodeURIComponent(new URL(candidate.url).pathname.split('/').pop() || '')
    return file && file !== candidate.title ? candidate.canvasName + ' · ' + file : candidate.canvasName
  } catch {
    return candidate.canvasName
  }
}

function offersChoice(intent: MagicReferenceIntent): boolean {
  const [first] = intent.candidates
  return Boolean(first && (intent.candidates.length > 1 || !uniqueLocalReference(intent) || (intent.structured && first.url !== intent.url)))
}

// The default local connection can turn a plain @name into a URL chip while the picker is open.
function sameChoice(open: MagicReferenceIntent, live: MagicReferenceIntent): boolean {
  return open.key === live.key || (!open.structured && live.structured && open.name === live.name &&
    open.candidates.some(candidate => live.candidates.some(row => row.key === candidate.key)))
}

export function MagicReferenceButton({ node, assets, assetsLoading = false, compact = false, sceneLooks }: Props): JSX.Element {
  const { t } = useTranslation()
  const buttonRef = React.useRef<HTMLButtonElement | null>(null)
  const [request, setRequest] = React.useState<{ projectId: string; canvasId: string; nodeId: string } | null>(null)
  const [ambiguities, setAmbiguities] = React.useState<MagicReferenceIntent[]>([])
  const open = ambiguities.length > 0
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
      activeCanvasId, currentNodes, canvases: entries, targetNodeId: live.id, projectAssets,
      projectAssetsLabel: t('generationCommon.composer.magicReferenceProjectAssets'),
    }), sceneLooks), [activeCanvasId, projectAssets, t, sceneLooks])
  const liveTarget = React.useCallback(() => {
    const owner = useProjectCanvasStore.getState()
    if (owner.projectId !== projectId || owner.activeCanvasId !== activeCanvasId) return
    const graph = useGenerationCanvasStore.getState()
    const live = graph.nodes.find(item => item.id === node.id)
    if (live && !live.locked) return { live, nodes: graph.nodes, edges: graph.edges, canvases: owner.canvases }
  }, [projectId, activeCanvasId, node.id])
  React.useEffect(() => { setAmbiguities([]) }, [activeCanvasId, projectId, node.id])
  const hasSyntax = hasMagicReferenceSyntax(node.prompt || '')

  React.useEffect(() => {
    if (!ambiguities.length) return undefined
    const close = (event: PointerEvent): void => {
      const target = event.target
      if (target instanceof Element && target.closest('[data-magic-reference-popover="true"]')) return
      if (target instanceof Node && buttonRef.current?.contains(target)) return
      setAmbiguities([])
    }
    window.addEventListener('pointerdown', close, true)
    return () => window.removeEventListener('pointerdown', close, true)
  }, [ambiguities.length])

  const connect = React.useCallback(() => {
    const current = liveTarget()
    if (!current) return
    const intents = readIntents(current.live, current.nodes, current.edges, current.canvases)
    if (!intents.length) {
      toast(t(hasMagicReferenceSyntax(current.live.prompt || '')
        ? 'generationCommon.composer.magicReferenceNoMatches' : 'generationCommon.composer.magicReferenceNoMentions'), 'info')
      return
    }
    const unique = intents.flatMap(intent => {
      const local = uniqueLocalReference(intent)
      return local && intent.occurrences.length && (!intent.structured || intent.url === local.url) ? [{ ...intent, candidates: [local] }] : []
    })
    const ambiguous = intents.filter(offersChoice)
    const missing = intents.filter(intent => intent.candidates.length === 0)
    const result = applyMagicReferences(node.id, unique)
    setAmbiguities(ambiguous)
    if (!ambiguous.length) {
      if (missing.length && missing.every(intent => isBlockingReference(intent.name)) && !result.failed) {
        toast(t('generationCommon.composer.magicReferenceNoSceneBlocking'), 'info')
      } else if (missing.length || result.failed) {
        toast(t('generationCommon.composer.magicReferenceFailed', { count: missing.length + result.failed }), 'error')
      } else if (result.connected) {
        toast(t('generationCommon.composer.magicReferenceConnected', { count: result.connected }), 'success')
      } else if (result.already || intents.every(intent => intent.connectedKey)) {
        toast(t('generationCommon.composer.magicReferenceAlreadyLinked'), 'info')
      }
    }
  }, [node.id, liveTarget, readIntents, t])

  React.useEffect(() => {
    if (!request) return
    if (request.projectId === projectId && request.canvasId === activeCanvasId && request.nodeId === node.id && !node.locked) {
      if (assetsLoading) return
      connect()
    }
    setRequest(null)
  }, [request, projectId, activeCanvasId, assetsLoading, node.id, node.locked, connect])

  const chooseAmbiguous = React.useCallback((intent: MagicReferenceIntent, candidate: ProjectReferenceCandidate): void => {
    const current = liveTarget()
    if (!current) return
    const refreshed = readIntents(current.live, current.nodes, current.edges, current.canvases).find(item => sameChoice(intent, item))
    const selected = refreshed?.candidates.find(item => item.key === candidate.key)
    if (!refreshed || !selected) {
      setAmbiguities(open => open.filter(item => !sameChoice(item, intent)))
      return
    }
    const result = applyMagicReferences(node.id, [{ ...refreshed, candidates: [selected] }])
    if (result.connected || result.already) {
      toast(t('generationCommon.composer.magicReferenceConnected', { count: 1 }), 'success')
      setAmbiguities(open => open.filter(item => !sameChoice(item, refreshed)))
    } else {
      toast(t('generationCommon.composer.magicReferenceFailed', { count: 1 }), 'error')
    }
  }, [liveTarget, readIntents, node.id, t])

  const rect = buttonRef.current?.getBoundingClientRect()
  const choices = React.useMemo(() => nodes && edges && canvases && !node.locked ? readIntents(node, nodes, edges, canvases)
    .filter(item => offersChoice(item) && ambiguities.some(open => sameChoice(open, item))) : [], [nodes, edges, canvases, node, readIntents, ambiguities])
  const popover = choices.length && rect && typeof document !== 'undefined'
    ? createPortal(
        <div
          data-magic-reference-popover="true"
          className="fixed z-[140] flex max-h-[calc(100vh-24px)] w-[320px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper/95 shadow-oxlyc-lg backdrop-blur-[16px]"
          style={{ left: Math.max(12, Math.min(rect.left, window.innerWidth - 332)), top: Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 360)) }}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <header className="flex shrink-0 items-start justify-between gap-3 border-b border-oxlyc-line-soft px-3 py-2.5">
            <div>
              <div className="text-body-sm font-semibold text-oxlyc-ink">{t('generationCommon.composer.magicReferenceAmbiguous')}</div>
              <div className="mt-0.5 text-micro text-oxlyc-ink-45">{t('generationCommon.composer.magicReferenceAmbiguousHint')}</div>
            </div>
            <button type="button" aria-label={t('common.close')} className="grid size-7 place-items-center rounded-full text-oxlyc-ink-45 hover:bg-oxlyc-ink-05" onClick={() => setAmbiguities([])}>
              <IconX size={15} />
            </button>
          </header>
          <div data-asset-browser-scroll className="min-h-0 max-h-[280px] overflow-y-auto p-2">
            {choices.map((intent) => (
              <section key={intent.key} className="mb-2 last:mb-0">
                <div className="px-1 pb-1 text-caption font-medium text-oxlyc-ink">@{intent.name}</div>
                <div className="grid gap-1">
                  {intent.candidates.map((candidate) => {
                    const media = { name: candidate.title, renderUrl: candidate.url, kind: candidate.assetKind, thumbUrl: candidate.node.result?.thumbnailUrl }
                    const connected = candidate.key === intent.connectedKey
                    return <AssetPreviewButton
                      key={candidate.key}
                      media={media}
                      aria-pressed={connected}
                      className="flex w-full items-center gap-2 rounded-oxlyc-sm border border-transparent p-1.5 text-left hover:border-oxlyc-accent/40 hover:bg-oxlyc-accent-soft"
                      onClick={() => chooseAmbiguous(intent, candidate)}
                    >
                      <AssetChoiceThumbnail media={media} className="size-10 shrink-0 rounded-oxlyc-sm object-cover" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-caption font-medium text-oxlyc-ink">{candidate.title}</span>
                        <span className="block truncate text-micro text-oxlyc-ink-45" title={candidateLocation(candidate)}>{candidateLocation(candidate)}</span>
                      </span>
                      {connected ? <span className="shrink-0 text-micro text-oxlyc-accent">{t('generationCommon.composer.magicReferenceCurrent')}</span> : null}
                      {candidate.assetKind === 'image' ? <IconPhoto size={15} className="text-oxlyc-ink-35" /> : null}
                    </AssetPreviewButton>
                  })}
                </div>
              </section>
            ))}
          </div>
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
        busy={request !== null}
        animated
        data-has-mentions={hasSyntax ? 'true' : 'false'}
        disabled={request !== null || node.locked}
        onClick={(event) => {
          event.stopPropagation()
          setAmbiguities([])
          if (assetsLoading) setRequest({ projectId, canvasId: activeCanvasId, nodeId: node.id })
          else connect()
        }}
      />
      {popover}
    </span>
  )
}
