import type { MagicReferenceIntent, ProjectReferenceCandidate } from './magicReferenceLinks'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import { preferCategory } from '../../assets/categorySource'
import { parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { currentCanvasImageMatches, isBlockingReference, referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'
export { isBlockingReference }

/** Visible canvas images take precedence over a logical card or scene-wide name, but not a pinned file/version. */
export function currentCanvasImageChoices(name: string, candidates: readonly ProjectReferenceCandidate[], connectedKey?: string): ProjectReferenceCandidate[] {
  const local = candidates.filter(row => row.currentCanvas && row.assetKind === 'image' && currentCanvasImageMatches(name, row.title, row.url))
  return distinctReferenceFiles(local, connectedKey)
}

export function isPinnedCardVersion(assetId: string, candidates: readonly ProjectReferenceCandidate[]): boolean {
  return assetId.includes(':image:') || candidates.some(row => row.publishedImageVersionId === assetId)
}

/** A named working image and the published look for the same role are separate files the user can choose. */
export function canvasLibraryImageChoices(intent: MagicReferenceIntent, candidates: readonly ProjectReferenceCandidate[],
  sceneLooks?: SceneCharacterLooks, videoAssetBindings?: unknown, projectId?: string): ProjectReferenceCandidate[] | undefined {
  const { name, url } = intent
  if (intent.libraryName || !name || intent.key.startsWith('voice:') || isBlockingReference(name) || /^分镜(?:图)?$/u.test(name)) return
  const card = intent.legacyCard && parseDramaCardReference(url ?? '')
  if (card && (card.projectId !== projectId || isPinnedCardVersion(card.assetId, candidates))) return
  const sameFile = (row: ProjectReferenceCandidate) => row.assetKind === 'image' && row.url === url
  if (intent.structured && !card && !intent.candidates.some(sameFile) || intent.pinnedFile && !intent.candidates.length) return
  const local = currentCanvasImageChoices(name, candidates, intent.connectedKey)
  const cardId = (row: ProjectReferenceCandidate) => row.publishedCardId || String(row.node.meta?.dramaAssetId || '')
  if (!local.some(row => !cardId(row) || row.node.meta?.canvasTitleOverride === true)) return
  const normalized = (value: string) => value.normalize('NFKC').trim().toLowerCase()
  const wanted = normalized(name)
  const bindings = Array.isArray(videoAssetBindings) ? videoAssetBindings.filter(binding => binding &&
    (binding.tag === name || binding.name === name || url && binding.imageUrl === url)) : []
  if (bindings.some(binding => typeof binding.id === 'string' && isPinnedCardVersion(binding.id, candidates))) return
  const scope = sceneLooks?.get(name) ?? (sceneLooks && [...sceneLooks].find(([role]) => normalized(role) === wanted)?.[1])
  const library = candidates.filter(row => {
    const id = cardId(row)
    if (!id || row.assetKind !== 'image') return false
    if (card) return id === card.assetId
    if (sameFile(row) || bindings.some(binding => binding.id === id && binding.imageUrl === row.url)) return true
    if (scope) return scope.has(id)
    return [row.title, ...(row.aliases ?? [])].some(alias => normalized(alias) === wanted) ||
      bindings.some(binding => binding.id === id)
  })
  if (!library.length) return
  const pinned = intent.pinnedFile ? intent.candidates.filter(row => row.assetKind === 'image') : intent.candidates.filter(sameFile)
  const files = distinctReferenceFiles([...local, ...library, ...pinned], intent.connectedKey, url)
  if (files.length > 1) return [...files, ...intent.candidates.filter(row => row.assetKind !== 'image')]
}

export function sceneBlockingChoices(intent: MagicReferenceIntent): ProjectReferenceCandidate[] {
  if (!isBlockingReference(intent.name)) return intent.candidates
  return intent.candidates.filter(row => row.assetKind === 'image' && (row.inCurrentScene ?? row.currentCanvas))
}

/** One visible choice per media file. Equivalent storyboard copies give way to the categorized original. */
export function referenceFileChoices(intent: MagicReferenceIntent, copies?: ReadonlyMap<string, string>): ProjectReferenceCandidate[] {
  const rows = distinctReferenceFiles(sceneBlockingChoices(intent), intent.connectedKey, intent.url, copies)
  // Order alternatives, never use their insertion order to decide a tie.
  return rows.sort((a, b) => Number(!!b.roleLook?.current) - Number(!!a.roleLook?.current) ||
    sourceRank(b, intent.connectedKey, intent.url) - sourceRank(a, intent.connectedKey, intent.url))
}

export function verifiedReferenceIntent(intent: MagicReferenceIntent, copies?: ReadonlyMap<string, string>): MagicReferenceIntent {
  const candidates = referenceFileChoices(intent, copies)
  const only = candidates.length === 1 && candidates[0]
  const key = (url: string) => referenceFileKey('image', copies?.get(url) ?? url)
  if (only && only.assetKind === 'image' && intent.url && only.url !== intent.url && key(only.url) === key(intent.url))
    return { ...intent, candidates, canonicalUrl: only.url }
  return { ...intent, candidates }
}

function sourceRank(row: ProjectReferenceCandidate, connectedKey?: string, url?: string) {
  if (row.key === connectedKey) return 8
  if (row.url === url) return row.currentCanvas ? 7 : 6
  if (row.currentCanvas) return row.node.meta?.classificationMirrorOf ? 4 : 5
  if (row.inCurrentScene && row.approvedBaseCardId) return 3
  if (row.approvedBaseCardId) return 2
  return row.inCurrentScene ? 1 : 0
}

export function distinctReferenceFiles(rows: readonly ProjectReferenceCandidate[], connectedKey?: string, url?: string,
  copies?: ReadonlyMap<string, string>): ProjectReferenceCandidate[] {
  const files = new Map<string, ProjectReferenceCandidate>()
  for (const row of rows) {
    const key = referenceFileKey(row.assetKind, row.assetKind === 'image' ? copies?.get(row.url) ?? row.url : row.url)
    const previous = files.get(key)
    // Two scene cards can intentionally share one photo. Preserve the actual wire or pinned copy,
    // otherwise keep the current scene's identity before dropping the duplicate thumbnail.
    if (previous?.roleLook && row.roleLook && previous.roleLook.current !== row.roleLook.current) {
      const prefer = (item: ProjectReferenceCandidate) =>
        item.key === connectedKey ? 3 : item.url === url && previous.url !== row.url ? 2 : item.roleLook?.current ? 1 : 0
      if (prefer(row) > prefer(previous)) files.set(key, row)
      continue
    }
    const category = previous && (row.currentCanvas || row.canvasId === 'project-assets') &&
      (previous.currentCanvas || previous.canvasId === 'project-assets') && row.assetKind === 'image'
      ? preferCategory(row.node, previous.node) : 0
    if (!previous || category < 0 || (!category && sourceRank(row, connectedKey, url) > sourceRank(previous, connectedKey, url)))
      files.set(key, row)
  }
  return [...files.values()]
}
