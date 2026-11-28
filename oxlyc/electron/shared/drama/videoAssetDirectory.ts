import { isProductionAsset } from './productionRules'
import type { DramaAsset, DramaAssetCategory, DramaLibrary } from './model'
import { dramaReservedAssetNames, isFinalDramaTurnaround, namedDramaImages, type DramaImageVersions } from './imageVersions'

export type DramaVideoAsset = {
  id: string
  /** Numbered alternative of this library card. The unnumbered row keeps the original asset ID. */
  sourceAssetId?: string
  /** A binding to this specific candidate stays valid when it becomes the working image. */
  imageVersionId?: string
  name: string
  category: DramaAssetCategory
  aliases: string[]
  roleNames?: string[]
  sceneIds: string[]
  canvasIds: string[]
  sceneCanvases?: Record<string, string>
  imageUrl?: string
}

type AssetDocument = {
  library: DramaLibrary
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
  const active = doc.library.assets.filter(isProductionAsset)
  const reservedNames = dramaReservedAssetNames(active)
  return active.flatMap(asset => {
    const generation = doc.generation?.[asset.id]
    const versions = namedDramaImages(asset.name, generation, reservedNames)
      .filter(row => row.image.projectId === projectId && !!row.image.url)
    const working = versions.find(row => row.current)
    const versionId = (image: { mediaKey?: string; url: string }) =>
      asset.id + ':image:' + encodeURIComponent(image.mediaKey || image.url)
    const sceneIds = [...new Set(asset.usages.map(use => use.sceneId))]
    const sceneCanvases = Object.fromEntries(sceneIds.flatMap(id => doc.sceneCanvases?.[id] ? [[id, doc.sceneCanvases[id]]] : []))
    const roleNames = asset.category === 'character' ? [...new Set([asset.subject, ...asset.usages.map(use => use.roleName)]
      .filter(Boolean).flatMap(name => [name, ...name.split(/\s+[\/／]\s+/u)]))] : []
    const base: DramaVideoAsset = { id: asset.id, name: asset.name, category: asset.category,
      aliases: ownAliases(asset, [...(inherited.get(asset.id) ?? []), ...roleNames]),
      ...(roleNames.length ? { roleNames } : {}),
      sceneIds, canvasIds: [...new Set(Object.values(sceneCanvases))],
      ...(Object.keys(sceneCanvases).length ? { sceneCanvases } : {}),
      ...(working ? { imageUrl: working.image.url } : {}),
      ...(working && (generation?.history?.length || isFinalDramaTurnaround(generation)) ? { imageVersionId: versionId(working.image) } : {}) }
    const alternatives = versions.filter(row => !row.current).map(({ name, image }): DramaVideoAsset => ({
      ...base, id: versionId(image), imageVersionId: versionId(image), sourceAssetId: asset.id,
      name, aliases: [], imageUrl: image.url,
    }))
    return [base, ...alternatives]
  })
}
