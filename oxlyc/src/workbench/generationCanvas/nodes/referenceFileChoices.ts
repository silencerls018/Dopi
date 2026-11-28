import { parseOxlycLocalAssetUrl } from '../../../media/oxlycLocalAssetUrl'
import type { MagicReferenceIntent, ProjectReferenceCandidate } from './magicReferenceLinks'

export function isBlockingReference(name: string): boolean {
  return /^(?:站位(?:图)?|blocking)(?:[-_ ]\d+)?(?:\.(?:png|jpe?g|webp|avif))?$/iu.test(name.trim())
}

export function sceneBlockingChoices(intent: MagicReferenceIntent): ProjectReferenceCandidate[] {
  if (!isBlockingReference(intent.name)) return intent.candidates
  return intent.candidates.filter(row => row.assetKind === 'image' && (row.inCurrentScene ?? row.currentCanvas))
}

/** One visible choice per media file within a mention. Keep the actual connected node when available. */
export function referenceFileChoices(intent: MagicReferenceIntent): ProjectReferenceCandidate[] {
  const files = new Map<string, ProjectReferenceCandidate>()
  const priority = (row: ProjectReferenceCandidate) => row.key === intent.connectedKey ? 3 :
    row.url === intent.url && row.currentCanvas ? 2 : row.currentCanvas ? 1 : 0
  for (const row of sceneBlockingChoices(intent)) {
    const local = parseOxlycLocalAssetUrl(row.url)
    const file = local ? [local.projectId, local.relativePath] : row.url
    const key = JSON.stringify([row.assetKind, file])
    const previous = files.get(key)
    if (!previous || priority(row) > priority(previous)) files.set(key, row)
  }
  return [...files.values()]
}
