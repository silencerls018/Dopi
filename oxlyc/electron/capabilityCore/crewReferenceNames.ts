import type { Asset, CrewPayload, Issue, Reference } from './crewDeliveryContract'

/** Names belong to the director; technical IDs and actual image availability are separate. */
export function directorReferences(payload?: CrewPayload): Reference[] {
  return [...(payload?.contexts ?? []), ...(payload?.shotBriefs ?? []), ...(payload?.units ?? [])]
    .flatMap(row => row.references ?? [])
}

export function resolveNamedReference(ref: Reference, assets: Asset[], path: string, issues: Issue[]): Reference {
  const matches = ref.assetId ? assets.filter(asset => asset.id === ref.assetId)
    : ref.name ? assets.filter(asset => asset.name === ref.name && asset.category === ref.category) : []
  if (matches.length > 1) {
    issues.push({ path, message: `@${ref.name ?? ref.assetId} 对应多个美术资产；请使用唯一名称，不猜选图片` })
    return ref
  }
  const asset = matches[0]
  if (asset && ref.name && (asset.name !== ref.name || asset.category !== ref.category)) {
    issues.push({ path, message: `导演引用 @${ref.name} 与美术 ${asset.name} 的名称或类别不一致；美术须沿用导演名称，视图放在 view 字段` })
    return ref
  }
  if (!asset && ref.name && (ref.assetRequired || ref.assetId)) {
    issues.push({ path, message: `等待美术交付同名资产 @${ref.name}；不接受“人物图”“三视图”等另起的资产名称` })
  }
  return asset ? { ...ref, name: ref.name ?? asset.name, assetId: asset.id } : ref
}

/** Check an art delivery before replacing the last valid submission. Additional art is allowed. */
export function validateArtReferenceNames(director: CrewPayload | undefined, assets: Asset[]): Issue[] {
  const issues: Issue[] = []
  directorReferences(director).forEach((ref, index) => {
    if (ref.name) resolveNamedReference(ref, assets, `director.references[${index}]`, issues)
  })
  return issues
}
