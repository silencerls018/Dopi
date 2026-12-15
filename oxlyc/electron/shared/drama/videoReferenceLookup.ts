type Version = { id: string; name: string; aliases: string[]; imageUrl?: string; sourceAssetId?: string; imageVersionId?: string; reservedBaseAliases?: string[] }
type Materialized = { title?: string; meta?: Record<string, unknown>; result?: { url?: string } | null }

/** Resolve the version actually pictured by an existing scene node, without changing the node or its wires. */
export function createDramaVideoLookup<T extends Version>(cards: readonly T[]) {
  const byId = new Map(cards.map(card => [card.id, card]))
  const byUrl = new Map<string, T[]>()
  const family = new Map<string, T[]>()
  for (const card of cards) {
    const root = card.sourceAssetId || card.id
    const group = family.get(root)
    if (group) group.push(card)
    else family.set(root, [card])
  }
  for (const card of cards) if (card.imageUrl) {
    const group = byUrl.get(card.imageUrl)
    if (group) group.push(card)
    else byUrl.set(card.imageUrl, [card])
  }
  return (node: Materialized) => {
    const meta = node.meta || {}
    const id = typeof meta.dramaAssetId === 'string' ? meta.dramaAssetId : typeof meta.assetId === 'string' ? meta.assetId : ''
    const url = node.result?.url
    const sameFile = url ? byUrl.get(url) ?? [] : []
    const root = byId.get(id)?.sourceAssetId || id.split(':image:')[0]
    const inFamily = sameFile.filter(row => (row.sourceAssetId || row.id) === root)
    const sameVersion = inFamily.find(row => row.id === id || row.imageVersionId === id) || (inFamily.length === 1 ? inFamily[0] : undefined)
    const card = id ? (url ? sameVersion : byId.get(id))
      : sameFile.length === 1 ? sameFile[0] : undefined
    if (!card) return
    const title = node.title?.trim()
    const prior = typeof meta.dramaDisplayName === 'string' ? meta.dramaDisplayName : undefined
    const otherNames = new Set((family.get(card.sourceAssetId || card.id) || []).filter(row => row.id !== card.id)
      .flatMap(row => [row.name, ...row.aliases]))
    for (const alias of card.reservedBaseAliases || []) otherNames.add(alias)
    const oldDefault = !prior && !!id && id !== card.id && !!title && otherNames.has(title)
    const name = title && (meta.canvasTitleOverride === true || title !== prior && !oldDefault) ? title : card.name
    const oldAliases = [prior, typeof meta.referenceTag === 'string' ? meta.referenceTag.replace(/^@/, '') : '',
      ...(Array.isArray(meta.referenceAliases) ? meta.referenceAliases : [])]
      .filter((s): s is string => typeof s === 'string' && !!s && !otherNames.has(s))
    return { card, name, aliases: [...new Set([...card.aliases, card.name, ...oldAliases].filter(alias => alias !== name))] }
  }
}
