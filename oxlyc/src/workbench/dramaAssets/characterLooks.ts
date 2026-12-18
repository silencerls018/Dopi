import type { LibraryDocument } from './librarySession'
import type { DramaAsset } from './model'

type SceneTag = { id: string; label: string }
type EpisodeGroup = { episode: string | null; scenes: SceneTag[] }
type Canvas = { id: string; name: string }
type CharacterSource = Pick<LibraryDocument, 'library' | 'sceneCanvases'> & {
  skillSource?: Pick<NonNullable<LibraryDocument['skillSource']>, 'raw'>
}
export type CharacterGroup = { key: string; name: string; ambiguousRole?: true; looks: { asset: DramaAsset; episodes: EpisodeGroup[] }[] }
const byNumber = new Intl.Collator('zh-CN', { numeric: true }).compare
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const records = (value: unknown) => Array.isArray(value) ? value.map(object) : []
const string = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim().normalize('NFKC') : ''

function ordinal(value: string): string {
  if (/^\d+$/.test(value)) return value.replace(/^0+(?=\d)/, '')
  const digits = '零一二三四五六七八九'
  const text = value.replace(/两/g, '二').replace(/〇/g, '零')
  if (![...text].every(char => digits.includes(char) || '十百千'.includes(char))) return ''
  if (!/[十百千]/.test(text)) return [...text].map(char => digits.indexOf(char)).join('')
  let result = 0, digit = 0
  for (const char of text) {
    if (digits.includes(char)) digit = digits.indexOf(char)
    else { result += (digit || 1) * ({ 十: 10, 百: 100, 千: 1000 }[char] || 0); digit = 0 }
  }
  return String(result + digit)
}

function episodeNumber(value: unknown) {
  const name = string(value)
  const match = /^(?:第\s*([\d零〇一二两三四五六七八九十百千]+)\s*[集话]|EP(?:ISODE)?\.?\s*(\d+)|(\d+))$/iu.exec(name)
  return match ? ordinal(match[1] || match[2] || match[3]) : ''
}

function qualified(value: unknown) {
  const name = string(value)
  const pair = /^(?:SC(?:ENE)?\.?\s*)?(\d+)\s*[-–]\s*(\d+[A-Z]?)(?=$|\s*[·|:、])/iu.exec(name)
    || /^第\s*([\d零〇一二两三四五六七八九十百千]+)\s*集\s*[·:,-]?\s*第?\s*(\d+[A-Z]?|[零〇一二两三四五六七八九十百千]+)\s*场(?=$|[\s·|:、])/iu.exec(name)
    || /^EP(?:ISODE)?\.?\s*(\d+)\s*[-·:]?\s*SC(?:ENE)?\.?\s*(\d+[A-Z]?)(?=$|[\s·|:、])/iu.exec(name)
  return pair ? { episode: ordinal(pair[1]), label: /^\d/.test(pair[2]) ? pair[2] : ordinal(pair[2]) } : undefined
}

function tagScenes(doc: CharacterSource, canvases: readonly Canvas[]) {
  const raw = doc.skillSource?.raw
  const meta = object(raw?.meta)
  const undivided = /(?:无|没有|未设|不设)\s*(?:集数|分集)(?:划分)?|不分集|未分集|不划分集|no episode division|not divided into episodes/iu.test(string(meta.episode_label))
  const episodes = new Map<string, Set<string>>()
  const episodeOf = (row: Record<string, unknown>) => episodeNumber(row.episode ?? row.episode_no ?? row.episode_number ?? row.episode_id ?? row.ep ?? row.episode_label)
  for (const row of [...records(raw?.scene_index), ...records(raw?.rows)]) {
    const id = string(row.sc)
    const episode = episodeOf(row)
    if (!id || !episode) continue
    const group = episodes.get(id) ?? new Set<string>()
    group.add(episode)
    episodes.set(id, group)
  }
  const projectEpisode = episodeOf(meta)
  const names = new Map(canvases.map(canvas => [canvas.id, canvas.name]))
  return new Map(doc.library.scenes.map(scene => {
    const bare = /^(?:SC(?:ENE)?\.?\s*|第\s*)?(\d+[A-Z]?)(?:\s*场)?$/iu.exec(string(scene.id))?.[1]
    const label = bare || scene.id
    const own = qualified(scene.id) || qualified(scene.name)
    const mapped = qualified(names.get(doc.sceneCanvases?.[scene.id] ?? ''))
    const perScene = episodes.get(scene.id)
    const episode = undivided ? null : own?.episode ?? (perScene?.size ? (perScene.size === 1 ? [...perScene][0] : null) : projectEpisode || mapped?.episode || null)
    const entry = !episode ? undefined : own ?? (mapped?.episode === episode ? mapped : undefined)
    const sceneLabel = entry && (!bare || byNumber(bare, entry.label) !== 0) ? entry.label : label
    return [scene.id, { episode, id: scene.id, label: sceneLabel }] as const
  }))
}

/** Use the same evidence as the episode labels in the lookbook. Bare scene numbers have no implied episode. */
export function manualEpisodeGroups(doc: CharacterSource, canvases: readonly Canvas[] = []) {
  const groups = new Map<string, string[]>()
  for (const { episode, id } of tagScenes(doc, canvases).values()) {
    if (!episode) continue
    const scenes = groups.get(episode) ?? []
    scenes.push(id)
    groups.set(episode, scenes)
  }
  return [...groups].sort(([a], [b]) => byNumber(a, b))
}

function indexCharacters(doc: CharacterSource, canvases: readonly Canvas[]) {
  const library = doc.library
  const characters = library.assets.filter(item => item.category === 'character')
  const raw = doc.skillSource?.raw
  const rows = records(raw?.rows)
  const byAsset = new Map<string, { role: string; scene: string }[]>()
  const evidence = (assetName: unknown, role: unknown, scene: unknown) => {
    if (typeof assetName !== 'string' || typeof scene !== 'string' || !scene) return
    const list = byAsset.get(assetName) ?? []
    list.push({ role: typeof role === 'string' ? role : '', scene })
    byAsset.set(assetName, list)
  }
  for (const row of rows) evidence(row.asset, row.role_key, row.sc)
  for (const [id, checks] of Object.entries({ ...object(raw?.dopi_partial_source_check), ...object(raw?.source_check) })) {
    for (const check of records(checks)) for (const [role, name] of Object.entries(object(check.cast))) evidence(name, role, id)
  }
  const rules = library.identityRules?.filter(rule => rule.kind !== 'separate') ?? []
  const edited = new Set(rules.flatMap(rule => [rule.sourceId, rule.targetId]))
  const assetsById = new Map(characters.map(item => [item.id, item]))
  const links = new Map<string, Set<string>>()
  const link = (a: string, b: string) => {
    const left = links.get(a) ?? new Set<string>(), right = links.get(b) ?? new Set<string>()
    left.add(b); right.add(a); links.set(a, left); links.set(b, right)
  }
  for (const rule of rules) if (assetsById.has(rule.sourceId) && assetsById.has(rule.targetId)) link('asset:' + rule.sourceId, 'asset:' + rule.targetId)
  // Explicitly added looks can originate from old cards that have no role key or family.
  const manual = new Set<string>()
  for (const row of library.supplements ?? []) {
    if (row.category !== 'character' || row.sceneId !== null) continue
    manual.add(row.assetId)
    if (!row.lookOfId) continue
    const source = assetsById.get(row.lookOfId), added = assetsById.get(row.assetId)
    if (!source || !added || source.subjectId !== added.subjectId) continue
    link('asset:' + source.id, 'asset:' + added.id)
  }
  const confirmedTargets = new Set(rules.filter(rule => rule.kind === 'merge').map(rule => rule.targetId))
  const owners = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const item of characters) {
    const declared = item.subjectId?.startsWith('role:') ? item.subjectId.slice(5) : ''
    const rawUses = edited.has(item.id) || manual.has(item.id) ? [] : byAsset.get(item.canonicalName) ?? []
    const roles = new Set([declared, ...item.usages.map(use => use.roleKey), ...rawUses.map(use => use.role)].filter(Boolean))
    const owner = roles.size === 1 ? [...roles][0] : confirmedTargets.has(item.id) ? declared : ''
    if (owner) { owners.set(item.id, owner); link('asset:' + item.id, 'role:' + owner) }
    else if (roles.size > 1) ambiguous.add(item.id)
    else if (!roles.size && item.subjectId) link('asset:' + item.id, 'family:' + item.subjectId)
  }
  const sceneTags = tagScenes(doc, canvases)
  const compareEpisodes = (a: string | null, b: string | null) => a === b ? 0 : a === null ? 1 : b === null ? -1 : byNumber(a, b)
  function episodesFor(item: DramaAsset): EpisodeGroup[] {
    // A split or manual replacement can intentionally have no scenes. Never restore its namesake's script rows.
    const sceneIds = new Set(item.usages.length || edited.has(item.id) || manual.has(item.id) ? item.usages.map(use => use.sceneId) :
      (byAsset.get(item.canonicalName) || []).map(use => use.scene))
    const groups = new Map<string | null, SceneTag[]>()
    for (const id of sceneIds) {
      const tag = sceneTags.get(id)
      if (!tag) continue
      const list = groups.get(tag.episode) ?? []
      list.push({ id, label: tag.label })
      groups.set(tag.episode, list)
    }
    return [...groups].map(([episode, scenes]) => ({ episode, scenes: scenes.sort((a, b) => byNumber(a.label, b.label)) }))
      .sort((a, b) => compareEpisodes(a.episode, b.episode))
  }

  const names = new Map(records(raw?.roles).map(role => [string(role.key), string(role.name)]))
  for (const role of library.cast ?? []) if (role.name) names.set(role.key, role.name)
  const groups: CharacterGroup[] = []
  const byAssetId = new Map<string, CharacterGroup>()
  const visited = new Set<string>()
  for (const item of characters) {
    const first = 'asset:' + item.id
    if (visited.has(first)) continue
    const todo = [first]
    const members: DramaAsset[] = []
    while (todo.length) {
      const next = todo.pop()!
      if (visited.has(next)) continue
      visited.add(next)
      if (next.startsWith('asset:')) members.push(assetsById.get(next.slice(6))!)
      for (const other of links.get(next) ?? []) todo.push(other)
    }
    const active = members.filter(member => !member.archived)
    if (!active.length) continue
    const representative = active.find(member => confirmedTargets.has(member.id) && owners.has(member.id))
      ?? active.find(member => owners.has(member.id)) ?? active[0]
    const owner = owners.get(representative.id)
    const name = (owner && (names.get(owner) || representative.usages.find(use => use.roleKey === owner)?.roleName))
      || representative.subject || representative.name
    // Use only asset/role evidence for identity. Equal display names can refer to different people.
    const key = owner ? 'role:' + owner : 'asset:' + representative.id
    const group: CharacterGroup = { key, name, looks: [], ...(!owner && members.some(member => ambiguous.has(member.id)) && { ambiguousRole: true }) }
    groups.push(group)
    for (const member of members) byAssetId.set(member.id, group)
  }
  // Preserve library order for looks whose first recorded appearance is the same.
  for (const asset of characters) {
    if (!asset.archived) byAssetId.get(asset.id)!.looks.push({ asset, episodes: episodesFor(asset) })
  }
  for (const group of groups) group.looks.sort((a, b) => {
    const first = a.episodes[0], second = b.episodes[0]
    if (!first || !second) return Number(!!second) - Number(!!first)
    return compareEpisodes(first.episode, second.episode) || byNumber(first.scenes[0].label, second.scenes[0].label)
  })
  return { groups, byAssetId }
}

export function buildCharacterGroups(doc: CharacterSource, canvases: readonly Canvas[]): CharacterGroup[] {
  return indexCharacters(doc, canvases).groups
}

export function buildCharacterLooks(doc: LibraryDocument, asset: DramaAsset, canvases: readonly Canvas[]) {
  const group = indexCharacters(doc, canvases).byAssetId.get(asset.id)
  return { name: group?.name || asset.subject || asset.name, looks: group?.looks ?? [] }
}
