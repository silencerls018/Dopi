import type { AssetKind, AssetRef, AssetSemanticTag, AssetAudioTag } from './assetTypes'
import type { AssetBrowserTab } from './assetBrowserModel'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'

export type ReferenceChoice = {
  key: string
  url: string
  label: string
  title?: string
  group: 'current' | 'canvas' | 'library'
  assetKind: AssetKind
  semanticTag?: AssetSemanticTag
  audioTag?: AssetAudioTag
  thumbUrl?: string
  index?: number
  linked?: boolean
  referenceLabel?: string
  timestamp?: number
  sourceNodeId?: string
  ownerResultId?: string
  versionGroup?: string
  isHistoricalResult?: boolean
  originSource?: 'canvas' | 'project'
}

export type PickerSort = 'newest' | 'oldest' | 'name'
export type PickerScope = 'quick' | 'all' | 'canvas' | 'project' | 'current'
export const mediaKinds: AssetKind[] = ['image', 'video', 'audio']
export const pickerScopes: PickerScope[] = ['quick', 'current', 'canvas', 'project', 'all']
export type ReferenceFamily = { key: string; cover: ReferenceChoice; versions: ReferenceChoice[] }
export const choiceName = (item: ReferenceChoice) => item.title || item.label
export const originOf = (item: ReferenceChoice) => item.originSource ?? (item.group === 'canvas' ? 'canvas' : 'project')

// Pick the initial medium by intent too. A connected audio clip must not be
// buried behind a whole project of unrelated images.
export function initialMediaKind(items: readonly ReferenceChoice[], kinds: AssetKind[], mention: boolean, scope: PickerScope = 'quick') {
  const find = (predicate: (item: ReferenceChoice) => boolean) =>
    kinds.find(k => items.some(item => item.assetKind === k && predicate(item)))
  if (scope === 'project' || scope === 'canvas') return find(item => originOf(item) === scope) ?? kinds[0] ?? 'image'
  if (scope === 'current') return find(item => item.group === 'current') ?? kinds[0] ?? 'image'
  const current = mention && (find(item => !!item.linked) || find(item => item.group === 'current'))
  return current || find(item => item.group === 'canvas') || find(item => item.group === 'library') ||
    find(() => true) || kinds[0] || 'image'
}

export function assetAsChoice(asset: AssetRef): ReferenceChoice {
  const local = asset.source === 'canvas' && !asset.otherCanvas
  const sourceNodeId = local && asset.origin.source === 'canvas' ? asset.origin.nodeId : undefined
  return {
    key: sourceNodeId && !asset.isHistoricalResult ? 'canvas:' + sourceNodeId : 'asset:' + asset.id,
    assetKind: asset.kind, group: local ? 'canvas' : 'library', label: asset.name,
    url: asset.renderUrl, thumbUrl: asset.thumbUrl, semanticTag: asset.semanticTag, audioTag: asset.audioTag,
    timestamp: Date.parse(asset.createdAt ?? '') || Date.parse(asset.updatedAt ?? '') || 0,
    sourceNodeId, ownerResultId: asset.ownerResultId, isHistoricalResult: asset.isHistoricalResult,
    versionGroup: sourceNodeId,
  }
}

export function choiceAsAsset(item: ReferenceChoice, projectId: string | null): AssetRef {
  const { sourceNodeId, ownerResultId } = item
  const base = {
    id: item.key, name: choiceName(item), kind: item.assetKind, renderUrl: item.url, thumbUrl: item.thumbUrl,
    semanticTag: item.semanticTag, audioTag: item.audioTag,
  }
  if (sourceNodeId) return {
    ...base, source: 'canvas', ownerNodeId: sourceNodeId, ownerResultId, isHistoricalResult: item.isHistoricalResult,
    origin: { source: 'canvas', nodeId: sourceNodeId, resultId: ownerResultId },
  }
  return { ...base, source: 'project', origin: { source: 'project', projectId: projectId || '',
    relativePath: parseOxlycLocalAssetUrl(item.url)?.relativePath || '' } }
}

function matchesCategory(item: ReferenceChoice, tag: AssetBrowserTab) {
  if (tag === 'all') return true
  if (tag === 'otherImage') return item.assetKind === 'image' && !item.semanticTag
  if (tag === 'otherAudio') return item.assetKind === 'audio' && !item.audioTag
  return item.semanticTag === tag || item.audioTag === tag
}

/** The cover is the current result, even if an older result was promoted. Sorting a family
 * by its newest output never changes the version order or the numbered references. */
export function referenceFamilies(items: readonly ReferenceChoice[], scope: PickerScope, sort: PickerSort,
  kind: AssetKind, tag: AssetBrowserTab = 'all', mention = false) {
  const quick = scope === 'quick'
  const byKey = new Map<string, ReferenceFamily>()
  const counts: Record<AssetKind, number> = { image: 0, video: 0, audio: 0 }
  const rows: ReferenceFamily[] = []
  for (const item of items) {
    if (scope === 'current' ? item.group !== 'current' : !quick && scope !== 'all' && originOf(item) !== scope) continue
    // Each assigned reference has its own position, even when two were picked from the same node.
    const separate = scope === 'current' || (quick && mention && item.group === 'current' && item.isHistoricalResult)
    const key = !separate && item.versionGroup
      ? JSON.stringify([item.assetKind, item.versionGroup]) : item.key
    let family = byKey.get(key)
    if (!family) {
      family = { key, cover: item, versions: [item] }
      byKey.set(key, family)
      if (item.assetKind === kind) rows.push(family)
    } else {
      family.versions.push(item)
      if (family.cover.isHistoricalResult && !item.isHistoricalResult) family.cover = item
    }
  }
  // A quick add should not point straight back at a reference already in the
  // receiving node. Its other versions remain accessible via Canvas / All.
  const eligible = (item: ReferenceChoice) => !quick || mention || item.group !== 'current'
  const projectCounts = { image: 0, video: 0, audio: 0 }
  for (const { cover } of byKey.values()) {
    if (!eligible(cover)) continue
    if (quick && cover.group === 'library') projectCounts[cover.assetKind]++
    else counts[cover.assetKind]++
  }
  for (const k of mediaKinds) counts[k] += Math.min(projectCounts[k], Math.max(0, 8 - counts[k]))
  const filtered = rows.filter(row => eligible(row.cover) && matchesCategory(row.cover, tag))
  for (const row of filtered) {
    if (row.versions.length > 1) row.versions.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
  }
  const collator = !quick && sort === 'name' ? new Intl.Collator(undefined, { numeric: true }) : null
  const rank = (item: ReferenceChoice) => item.group === 'current' ? (item.linked ? 0 : 1)
    : item.key.startsWith('shot-diagram:') ? 2 : item.group === 'canvas' ? 3 : 4
  filtered.sort((a, b) => {
    if (quick) {
      const priority = rank(a.cover) - rank(b.cover)
      if (priority) return priority
      if (a.cover.group === 'current') return (a.cover.index ?? 0) - (b.cover.index ?? 0)
    }
    if (scope === 'current') return (a.cover.index ?? 0) - (b.cover.index ?? 0)
    if (collator) return collator.compare(choiceName(a.cover), choiceName(b.cover))
    const x = a.versions[0].timestamp || 0, y = b.versions[0].timestamp || 0
    if (!x || !y) return Number(!x) - Number(!y)
    return quick || sort === 'newest' ? y - x : x - y
  })
  // Keep the quick shelf focused: existing mentions and canvas results, plus
  // enough recent project files to fill two rows on a new or sparse canvas.
  if (!quick) return { rows: filtered, counts }
  const end = filtered.findIndex((row, i) => i >= 8 && row.cover.group === 'library')
  return { rows: end < 0 ? filtered : filtered.slice(0, end), counts }
}
