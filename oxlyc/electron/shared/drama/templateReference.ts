import { parseOxlycLocalAssetUrl } from '../oxlycLocalAssetUrl'
import type { DramaAssetCategory } from './model'

type TemplateNode = {
  kind?: string
  title?: string
  categoryId?: string
  status?: string
  locked?: boolean
  result?: unknown
  history?: unknown
  runs?: unknown
  meta?: Record<string, unknown>
}

type TemplateUse = 'automatic' | 'manualLink'

type TemplateCard = {
  id: string
  name: string
  category?: string
  aliases?: readonly string[]
  imageUrl?: string
  finalImageUrl?: string
  sourceAssetId?: string
  canvasIds?: readonly string[]
}

const normalize = (value: string) => value.trim().normalize('NFKC').toLowerCase()

/** Only grouped asset templates created by the canvas importer can relinquish an empty local slot. */
export function templateAssetCategory(node: TemplateNode, use: TemplateUse = 'automatic'): DramaAssetCategory | undefined {
  const meta = node.meta
  if (
    node.kind !== 'image' || node.result || node.locked ||
    typeof meta?.assetId !== 'string' || !meta.assetId.trim() ||
    typeof meta.groupKey !== 'string' || !meta.groupKey.trim() ||
    meta.referencePolicy === 'pinned' || meta.dramaImageVersionId || meta.assetId.includes(':image:') ||
    meta.assetId.startsWith('node:') || meta.source || meta.canvasTitleOverride ||
    meta.classificationMirrorOf || meta.projectReferenceProxy || meta.referencedNodeId
  ) return
  // A Smart Link click can use a separate approved file without touching the failed
  // job. Background sync and category placement must still leave that job alone.
  if (node.status && node.status !== 'idle') {
    if (use !== 'manualLink' || (node.status !== 'recoverable' && node.status !== 'error')) return
    if (Array.isArray(node.history) && node.history.length) return
    if (Array.isArray(node.runs) && node.runs.some(run => run?.status === 'running' || run?.status === 'queued')) return
  }
  if (node.categoryId === 'cast') return 'character'
  if (node.categoryId === 'scene' || node.categoryId === 'prop') return node.categoryId
  // Single-item groups in a scene board inherit the parent board's category.
  const category = meta.assetType ?? meta.visualTag ?? /:(character|scene|prop):/u.exec(meta.groupKey)?.[1]
  if (category === 'scene' || category === 'prop' || category === 'character') return category
}

/** Imported template IDs can predate the library. Only an exact name/alias and a unique approved file may bridge them. */
export function matchTemplateCard<T extends TemplateCard>(
  node: TemplateNode, cards: readonly T[], projectId: string, canvasId: string, use: TemplateUse = 'automatic',
): T | undefined {
  const category = templateAssetCategory(node, use)
  if (!category || !node.title?.trim() || !projectId || !canvasId) return
  const title = normalize(node.title)
  const id = node.meta?.dramaAssetId || node.meta?.assetId
  const named = cards.filter(card => !card.sourceAssetId && !card.id.includes(':image:') &&
    card.category === category && [card.name, ...(card.aliases ?? [])].some(name => normalize(name) === title))
  const known = cards.find(card => card.id === id)
  if ((known && !named.includes(known)) || (!known && node.meta?.dramaAssetId)) return
  const local = named.filter(card => card.canvasIds?.includes(canvasId))
  const choices = local.length ? local : named.filter(card => !card.canvasIds?.length)
  if (choices.length !== 1 || (known && known !== choices[0])) return
  const card = choices[0]
  if (card.finalImageUrl && card.imageUrl === card.finalImageUrl &&
      parseOxlycLocalAssetUrl(card.finalImageUrl)?.projectId === projectId) return card
}
