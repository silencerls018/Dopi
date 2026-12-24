import { isProductionAsset } from './productionRules'
import type { DramaAsset, DramaAssetCategory, DramaLibrary } from './model'
import { dramaReservedAssetNames, isFinalDramaTurnaround, namedDramaImages, type DramaImageVersions } from './imageVersions'

export type RemovedDramaAsset = Pick<DramaAsset, 'id' | 'name' | 'category'> & { urls: string[] }
export type DramaDirectoryState = { cards: DramaVideoAsset[]; removed: RemovedDramaAsset[] }

export type DramaVideoAsset = {
  id: string
  /** A published breakdown has a home in a canvas category. Drafts and individual versions do not. */
  fromBreakdown?: true
  /** Explicitly cleared final. Set on the base only, never on a numbered candidate. */
  finalDemoted?: true
  /** A lone character candidate is searchable by version, but is not a choice for a bare role name. */
  candidateOnly?: true
  /** The user explicitly chose this reference with “暂用此图”. */
  videoProvisional?: true
  /** Numbered alternative of this library card. The unnumbered row keeps the original asset ID. */
  sourceAssetId?: string
  /** A binding to this specific candidate stays valid when it becomes the working image. */
  imageVersionId?: string
  name: string
  category: DramaAssetCategory
  aliases: string[]
  roleNames?: string[]
  /** Only families with a user-added version. A bare subject can follow the state chosen for the scene. */
  stateFamily?: { id: string; name: string; manual: boolean }
  sceneIds: string[]
  canvasIds: string[]
  sceneCanvases?: Record<string, string>
  imageUrl?: string
  /** Approved file for existing references that follow this card. Candidate rows have no final. */
  finalImageUrl?: string
}

type AssetDocument = {
  library: DramaLibrary
  appliedAnalysisTasks?: string[]
  importedBreakdown?: boolean
  completedSkillDraftRevision?: number
  importedScript?: string
  skillSource?: { raw: Record<string, unknown> }
  sceneCanvases?: Record<string, string>
  generation?: Record<string, DramaImageVersions>
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

/** The card's current name is the reference spelling. A look's script name is only an alias. */
export function dramaReferenceAliases(asset: DramaAsset, extra: readonly string[] = []): string[] {
  return [...new Set([asset.canonicalName, asset.sourceName, asset.subject,
    ...(asset.referenceAliases ?? []), ...extra].filter((name) => !!name && name !== asset.name))]
}

export function dramaImageVersionId(assetId: string, image: { mediaKey?: string; url: string }): string {
  return assetId + ':image:' + encodeURIComponent(image.mediaKey || image.url)
}

/** Keep equal aliases on all matching cards. The caller can disambiguate by shot/scene or stable ID. */
export function dramaVideoAssetDirectory(doc: AssetDocument, projectId: string): DramaVideoAsset[] {
  const rawAliases = record(doc.skillSource?.raw?.canon)
  const byId = new Map(doc.library.assets.map(asset => [asset.id, asset]))
  function ownAliases(asset: DramaAsset, inherited: readonly string[] = []) {
    const aliases = Object.entries(record(rawAliases[asset.category]))
      .filter(([, canonical]) => canonical === asset.canonicalName).map(([alias]) => alias)
    return dramaReferenceAliases(asset, [...aliases, ...inherited])
  }
  const inherited = new Map<string, string[]>()
  for (const rule of doc.library.identityRules ?? []) {
    if (rule.kind !== 'merge') continue
    const source = byId.get(rule.sourceId)
    if (!source?.archived) continue
    inherited.set(rule.targetId, [...(inherited.get(rule.targetId) ?? []), source.name, ...ownAliases(source),
      ...(inherited.get(source.id) ?? [])])
  }
  const active = doc.library.assets.filter(asset => isProductionAsset(asset) && !asset.identityReview)
  const manual = new Set(doc.library.supplements?.filter(item => item.sceneId === null).map(item => item.assetId))
  const manualStates = new Set(doc.library.supplements?.filter(row => row.lookOfId).map(row => row.assetId))
  const families = new Set(active.filter(asset => manualStates.has(asset.id)).map(asset => asset.subjectId))
  const published = !!(doc.appliedAnalysisTasks?.length || doc.skillSource || doc.importedScript || doc.importedBreakdown || doc.completedSkillDraftRevision)
  const reservedNames = dramaReservedAssetNames(active)
  return active.flatMap(asset => {
    const generation = doc.generation?.[asset.id]
    const versions = namedDramaImages(asset.name, generation, reservedNames)
      .filter(row => row.image.projectId === projectId && !!row.image.url)
    // Keep the sole candidate available to the file picker and explicit version references.
    const onlyCandidate = !generation?.finalDemoted && !generation?.selected && !generation?.provisional && versions.length === 1 ? versions[0] : undefined
    const reference = versions.find(row => row.current) ?? onlyCandidate
    const sceneIds = [...new Set(asset.usages.map(use => use.sceneId))]
    const sceneCanvases = Object.fromEntries(sceneIds.flatMap(id => doc.sceneCanvases?.[id] ? [[id, doc.sceneCanvases[id]]] : []))
    const roleNames = asset.category === 'character' ? [...new Set([asset.subject, ...asset.usages.map(use => use.roleName)]
      .filter(Boolean).flatMap(name => [name, ...name.split(/\s+[/／]\s+/u)]))] : []
    const base: DramaVideoAsset = { id: asset.id, name: asset.name, category: asset.category,
      ...(asset.category === 'character' && onlyCandidate && { candidateOnly: true as const }),
      ...(asset.subjectId && families.has(asset.subjectId) && { stateFamily: { id: asset.subjectId, name: asset.subject, manual: manualStates.has(asset.id) } }),
      aliases: ownAliases(asset, [...(inherited.get(asset.id) ?? []), ...roleNames, ...(onlyCandidate ? [onlyCandidate.name] : [])]),
      ...(roleNames.length ? { roleNames } : {}),
      sceneIds, canvasIds: [...new Set(Object.values(sceneCanvases))],
      ...(Object.keys(sceneCanvases).length ? { sceneCanvases } : {}),
      ...(reference ? { imageUrl: reference.image.url } : {}),
      ...(reference && (generation?.history?.length || isFinalDramaTurnaround(generation)) ? { imageVersionId: dramaImageVersionId(asset.id, reference.image) } : {}) }
    const alternatives = versions.filter(row => row !== reference).map(({ name, image }): DramaVideoAsset => {
      const id = dramaImageVersionId(asset.id, image)
      return { ...base, id, imageVersionId: id, sourceAssetId: asset.id, name, aliases: [], imageUrl: image.url }
    })
    const selected = generation?.selected
    if (reference?.role === 'provisional') base.videoProvisional = true
    if (!selected && generation?.finalDemoted) base.finalDemoted = true
    if (selected?.projectId === projectId && selected.url) base.finalImageUrl = selected.url
    if (published || manual.has(asset.id) && base.finalImageUrl) base.fromBreakdown = true
    return [base, ...alternatives]
  })
}

/** Retired images are discoverable in the media browser, never in automatic reference matching. */
export function removedDramaAssets(doc: AssetDocument, projectId: string): RemovedDramaAsset[] {
  return doc.library.assets.filter(asset => asset.userDeleted).map(({ id, name, category }) => {
    const record = doc.generation?.[id]
    const images = [record?.selected, record?.provisional, ...(record?.history ?? [])]
    const urls = [...new Set(images.flatMap(image => image?.projectId === projectId && image.url ? [image.url] : []))]
    return { id, name, category, urls }
  })
}
