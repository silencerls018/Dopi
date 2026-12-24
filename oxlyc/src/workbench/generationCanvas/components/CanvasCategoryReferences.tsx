import React from 'react'
import { Menu } from '@mantine/core'
import { IconArrowUpRight, IconLibrary } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycImage } from '../../../design/media'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { parseOxlycLocalAssetUrl } from '../../../media/oxlycLocalAssetUrl'
import { parsePromptSegments } from '../../assets/promptMentions'
import { useDramaVideoReferences } from '../../assets/useDramaVideoReferences'
import { categoryForAsset } from '../../assets/categorySource'
import { DRAMA_OPEN_EVENT } from '../../../../electron/shared/dramaAnalysisTool'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'
import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { videoReferenceListRanges } from '../../../../electron/shared/drama/sceneAnchorReference'
import { getCategoryIcon } from '../../sidebar/categoryIcons'
import { useWorkbenchStore } from '../../workbenchStore'
import type { ProjectCategory } from '../../project/projectCategories'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { usesMagneticConnectionHandles } from '../model/generationNodeKinds'
import { sortEdgesByOrder } from '../model/graphOps'
import { magicBindings, pendingReferenceChoices } from '../model/magicReferenceBindings'
import { asUrl } from '../runner/referenceUrl'
import { resolveNodeVisualSize } from '../nodes/nodeSizing'
import { inlineComposerSideOutset } from '../nodes/inlineComposerLayout'
import { getNodeSize } from './generationCanvasGeometry'
import { focusCategoryNode } from './categoryMoveFeedback'
import { categoryNodeName } from './categoryNodeName'
import { localNodeThumbnail, paintNodeThumbnail } from './nodeThumbnail'
import './canvasCategoryReferences.css'

type CanvasReference = { node: GenerationCanvasNode; category: ProjectCategory }
type Reference = CanvasReference | { card: DramaVideoAsset; projectId: string }
type LayerProps = {
  allNodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  targets: GenerationCanvasNode[]
  activeCategoryId: string
  selectedId: string
  zoom: number
  offsetX: number
  stageWidth: number
}

// Authored video drafts can already identify a real image before a wire is materialized.
// Require the binding, the reference-list chip and the source's current file to agree.
function savedVideoImages(target: GenerationCanvasNode, projectId: string, canvasId: string) {
  const saved = new Map<string, Set<string>>()
  const rows = target.meta?.videoAssetBindings
  const prompt = target.prompt
  if (!projectId || !canvasId || target.kind !== 'video' || !Array.isArray(rows) || !rows.length ||
    typeof prompt !== 'string' || !prompt.includes('@[asset:')) return saved
  const pending = pendingReferenceChoices(target)
  const wired = magicBindings(target)
  const owners = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row?.canvasId !== canvasId || typeof row.nodeId !== 'string' || !row.nodeId || row.nodeId === target.id) continue
    const url = asUrl(row.imageUrl)
    if (!url || parseDramaCardReference(url) ||
      (url.startsWith('oxlyc-local:') && parseOxlycLocalAssetUrl(url)?.projectId !== projectId)) continue
    const key = referenceFileKey('image', url)
    // A magic binding was created with a wire. Its removal must not revive the navigation badge.
    if (wired.some(binding => binding.nodeId === row.nodeId && binding.canvasId === canvasId && referenceFileKey('image', binding.url) === key)) continue
    if (pending.some(choice => 'mediaKind' in choice
      ? choice.mediaKind === 'image' && (choice.name === row.name || choice.name === row.tag)
      : choice.nodeId === row.nodeId && referenceFileKey('image', choice.url) === key)) continue
    if (!owners.has(key)) owners.set(key, new Set())
    owners.get(key)!.add(row.nodeId)
  }
  if (!owners.size) return saved
  for (const range of videoReferenceListRanges(prompt)) {
    for (const segment of parsePromptSegments(prompt.slice(range.start, range.end))) {
      if (segment.type !== 'mention') continue
      const key = referenceFileKey('image', segment.url)
      for (const id of owners.get(key) ?? []) {
        if (!saved.has(id)) saved.set(id, new Set())
        saved.get(id)!.add(key)
      }
    }
  }
  return saved
}

// Only resolve the selected card's references. A shared first/last frame gets one entry.
function selectedReferences(allNodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[], activeCategoryId: string,
  categories: ProjectCategory[], target: GenerationCanvasNode, projectId: string, canvasId: string): CanvasReference[] {
  const incoming = edges.filter(edge => edge.target === target.id)
  const saved = savedVideoImages(target, projectId, canvasId)
  if (!incoming.length && !saved.size) return []
  const ids = new Set(sortEdgesByOrder(incoming).map(edge => edge.source))
  const sources = new Map<string, CanvasReference>()
  for (const node of allNodes) {
    if (node.meta?.projectReferenceProxy) continue
    if (!ids.has(node.id)) {
      const keys = saved.get(node.id)
      if (!keys || node.result?.type !== 'image' || !node.result.url || !keys.has(referenceFileKey('image', node.result.url))) continue
    }
    const id = node.categoryId || 'shots'
    // The audio category opens the library rather than the canvas.
    if (id === activeCategoryId || id === 'audio') continue
    const category = categories.find(item => item.id === id && !item.isHidden)
    if (category) sources.set(node.id, { node, category })
  }
  for (const id of saved.keys()) ids.add(id)
  return Array.from(ids).flatMap(id => sources.get(id) ?? [])
}

/** Resolve a library binding to its classified file when available. Otherwise open its library card. */
function librarySources(target: GenerationCanvasNode, projectId: string, cards: readonly DramaVideoAsset[], sources: CanvasReference[],
  nodes: GenerationCanvasNode[], categories: ProjectCategory[], activeCategoryId: string): Reference[] {
  const saved = target.meta?.videoAssetBindings
  if (!target.prompt || !Array.isArray(saved) || !cards.length) return sources
  const mentioned = new Set(videoReferenceListRanges(target.prompt).flatMap(range =>
    parsePromptSegments(target.prompt!.slice(range.start, range.end)).flatMap(segment =>
      segment.type === 'mention' ? [referenceFileKey('image', segment.url)] : [])))
  for (const { node } of sources) if (node.result?.url) mentioned.delete(referenceFileKey('image', node.result.url))
  const pending = pendingReferenceChoices(target)
  const result: Reference[] = [...sources]
  for (const row of saved) {
    if (!row?.id || row.nodeId || row.canvasId || row.replacesCardId) continue
    const card = cards.find(item => item.id === row.id || item.imageVersionId === row.id)
    if (!card?.imageUrl) continue
    // A legacy temporary image can coexist with a final already used by this shot.
    // Only a card binding can match either file. Explicit image versions stay pinned.
    const files = card.videoProvisional && row.id === card.id && !card.sourceAssetId
      ? [card.finalImageUrl, card.imageUrl] : [card.imageUrl]
    const key = files.flatMap(url => url && parseOxlycLocalAssetUrl(url)?.projectId === projectId
      ? [referenceFileKey('image', url)] : []).find(file => mentioned.has(file) &&
        (!row.imageUrl || referenceFileKey('image', row.imageUrl) === file))
    if (!key) continue
    if (pending.some(choice => 'mediaKind' in choice ? choice.mediaKind === 'image' &&
      [row.name, row.tag, card.name, ...card.aliases].includes(choice.name) : referenceFileKey('image', choice.url) === key)) continue
    const category = categories.find(item => item.id === categoryForAsset[card.category] && item.id !== activeCategoryId && !item.isHidden)
    const node = category && nodes.find(item => item.categoryId === category.id && !item.meta?.projectReferenceProxy &&
      item.meta?.dramaAssetId === card.id && item.result?.type === 'image' && item.result.url && referenceFileKey('image', item.result.url) === key)
    result.push(node && category ? { node, category } : { card, projectId })
    mentioned.delete(key)
  }
  return result
}

function jumpTo(source: Reference) {
  if ('node' in source) return focusCategoryNode(source.node.id)
  const { card, projectId } = source
  window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId, assetId: card.sourceAssetId || card.id } }))
}

// The source is on another board. Never load an original, start a video or
// scan the current DOM to populate its tiny badge.
const Thumbnail = React.memo(function Thumbnail({ node, category }: CanvasReference) {
  const result = node.result
  const cached = useCanvasPerformanceStore(state => result?.url ? state.entries[result.url]?.result?.url : undefined)
  const preview = result && localNodeThumbnail(result, cached)
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const [failed, setFailed] = React.useState<string>()
  const Icon = getCategoryIcon(category.iconName)
  React.useEffect(() => {
    if (canvas.current) canvas.current.hidden = !result || !paintNodeThumbnail(canvas.current, node.id, result, preview, null)
  }, [node.id, result, preview, failed])
  return <span className="category-reference-thumb" aria-hidden="true">
    <Icon size={14} stroke={1.7} />
    {preview && preview !== failed
      ? <OxlycImage src={preview} onError={() => setFailed(preview)} />
      : <canvas ref={canvas} hidden />}
  </span>
})

const ReferenceButton = React.memo(function ReferenceButton({ targetId, sources, compact }: {
  targetId: string; sources: Reference[]; compact: boolean
}) {
  const { t } = useTranslation()
  const [opened, setOpened] = React.useState(false)
  const button = React.useRef<HTMLButtonElement>(null)
  const multiple = sources.length > 1
  const thumbnail = (source: Reference) => 'node' in source ? <Thumbnail {...source} />
    : <span className="category-reference-thumb" aria-hidden="true"><IconLibrary size={14} /></span>
  const describe = (source: Reference, index: number) => {
    if ('card' in source) {
      const group = t('generationCommon.composer.magicReferenceDramaLibrary')
      const name = source.card.name, text = group + ' · ' + name
      return { group, name, text, full: text }
    }
    const { category, node } = source
    const group = category.isBuiltin
      ? t(`libraries.sidebar.builtinCategory.${category.id}` as 'libraries.sidebar.builtinCategory.shots')
      : category.name
    const fallback = node.result?.type === 'image' ? t('assetLibrary.referenceImage') : t('generationCommon.node.unnamed')
    const name = categoryNodeName(node) || (multiple ? `${fallback} ${String(index + 1).padStart(2, '0')}` : fallback)
    return { group, name, text: group === name ? name : group + ' · ' + name, full: group + ' · ' + (node.title || name) }
  }
  const first = sources[0]
  const primary = describe(first, 0)
  const label = multiple ? t('generationCommon.node.categoryReferences', { count: sources.length })
    : t('generationCommon.node.categoryReference', { target: primary.text })
  const trigger = <button type="button" ref={button} className="category-reference-button" data-category-reference={targetId}
    data-compact={compact || undefined} data-canvas-pointer-lock="true" aria-label={label}
    title={multiple ? label : primary.full} aria-haspopup={multiple ? 'menu' : undefined}
    onPointerDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onClick={event => {
      event.stopPropagation()
      if (multiple) setOpened(true)
      else jumpTo(first)
    }}>
    {thumbnail(first)}
    {!compact && <span className="category-reference-label">{primary.text}</span>}
    {multiple ? <span className="category-reference-count">+{sources.length - 1}</span>
      : <IconArrowUpRight className="category-reference-arrow" size={14} aria-hidden="true" />}
  </button>
  // Only the open picker should register document listeners, even on large canvases.
  if (!multiple || !opened) return trigger
  return <Menu opened onChange={setOpened} closeOnEscape={false} withinPortal zIndex={9500} width={268} position="bottom-end"
    classNames={{ itemLabel: 'category-reference-row' }}
    transitionProps={{ duration: 0 }} withInitialFocusPlaceholder={false}>
    <Menu.Target>{trigger}</Menu.Target>
    <Menu.Dropdown className="category-reference-menu" aria-label={label}
      data-canvas-pointer-lock="true" data-canvas-keyboard-lock="true" data-canvas-wheel-lock="true"
      onPointerDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}
      onKeyDownCapture={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        setOpened(false)
        requestAnimationFrame(() => button.current?.focus({ preventScroll: true }))
      }}>
      {sources.map((source, index) => {
        const { name, group, text, full } = index ? describe(source, index) : primary
        const key = 'node' in source ? source.node.id : 'library:' + source.card.id
        return <Menu.Item key={key} data-category-reference-source={key}
          title={full} aria-label={t('generationCommon.node.categoryReference', { target: text })}
          onClick={() => jumpTo(source)}>
          {thumbnail(source)}
          <span className="category-reference-name" dir="auto">{name}</span>
          <span className="category-reference-group" dir="auto">{group}</span>
          <IconArrowUpRight className="category-reference-arrow" size={14} aria-hidden="true" />
        </Menu.Item>
      })}
    </Menu.Dropdown>
  </Menu>
})

// Badges sit outside media and below node controls. Prefer the input side,
// shrinking in narrow gutters and switching sides at the viewport boundary.
function referenceAnchor(target: GenerationCanvasNode, neighbours: GenerationCanvasNode[], scale: number) {
  const { x, y } = target.position
  const { height, width } = resolveNodeVisualSize(target)
  const magnetic = usesMagneticConnectionHandles(target.kind)
  const clearance = magnetic ? Math.min(84, height / 2 + 14) : 14
  const centre = y + height / 2 - clearance - 21 * scale
  const left = x - 12 * scale
  const right = x + width + 12 * scale
  const bounds = { top: centre - 19 * scale, bottom: centre + 19 * scale }
  let leftRoom = 194, rightRoom = 194
  for (const other of neighbours) {
    if (other.id === target.id || other.position.y > bounds.bottom) continue
    const size = getNodeSize(other)
    if (other.position.y + size.height < bounds.top) continue
    const outset = inlineComposerSideOutset(other)
    const start = other.position.x - outset
    const end = other.position.x + size.width + outset
    if (start <= left) leftRoom = Math.min(leftRoom, (left - end) / scale)
    if (end >= right) rightRoom = Math.min(rightRoom, (start - right) / scale)
  }
  return { left, right, centre, leftRoom, rightRoom }
}

export const CanvasCategoryReferences = React.memo(function CanvasCategoryReferences(props: LayerProps) {
  const { allNodes, edges, targets, activeCategoryId, selectedId, zoom, offsetX, stageWidth } = props
  const categories = useWorkbenchStore(state => state.categories)
  const projectId = useProjectCanvasStore(state => state.projectId)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const target = targets.find(node => node.id === selectedId)
  const saved = target?.meta?.videoAssetBindings
  const hasLibrary = target?.kind === 'video' && Array.isArray(saved) && saved.some(row => row?.id && !row.nodeId)
  const { cards } = useDramaVideoReferences(hasLibrary ? projectId : null)
  const sources = React.useMemo(() => {
    if (!target) return []
    const local = selectedReferences(allNodes, edges, activeCategoryId, categories, target, projectId, canvasId)
    return hasLibrary ? librarySources(target, projectId, cards, local, allNodes, categories, activeCategoryId) : local
  }, [allNodes, edges, activeCategoryId, categories, target, projectId, canvasId, hasLibrary, cards])
  const scale = 1 / Math.max(.6, zoom)
  const anchor = React.useMemo(() => target && sources.length
    ? referenceAnchor(target, zoom < .6 ? [] : targets, scale) : null, [target, sources.length, targets, scale, zoom])
  if (!anchor) return null
  const { left, right, centre, leftRoom, rightRoom } = anchor
  const before = Math.min(leftRoom, (left * zoom + offsetX) / (scale * zoom))
  const after = Math.min(rightRoom, (stageWidth - right * zoom - offsetX) / (scale * zoom))
  const flip = before < 72 && after > before
  const compact = zoom < .6 || (flip ? after : before) < 194
  return <div className="category-reference-layer">
    <div className="category-reference-anchor" data-right={flip || undefined}
      style={{ transform: `translate(${flip ? right : left}px, ${centre}px) scale(${scale})` }}>
      <ReferenceButton key={selectedId} targetId={selectedId} sources={sources} compact={compact} />
    </div>
  </div>
})
