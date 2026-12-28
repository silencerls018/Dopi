import { isProductionAsset } from '../../../../electron/shared/drama/productionRules'
import { isWardrobeEdit } from '../../../../electron/shared/drama/wardrobeEdit'
import { buildCharacterGroups, type CharacterGroup } from '../characterLooks'
import type { LibraryDocument } from '../librarySession'
import type { DramaAsset, DramaAssetCategory, DramaLibrary } from '../model'
import { buildSceneVariantGroups } from '../sceneVariants'

export const dossierCategories = ['character', 'scene', 'prop'] as const
export const dossierNames = { character: '人物', scene: '场景', prop: '道具' } as const

type Owner = NonNullable<DramaLibrary['cast']>[number]
export type DossierVersion = {
  asset: DramaAsset
  label: string
  stage: string
  /** Only a recorded state addition can belong to a different outfit card. */
  outfitId: string
  scenes: string[]
  features?: string
  search: string
}
export type DossierEntry = {
  id: string
  category: DramaAssetCategory
  name: string
  role?: Owner
  roleKey?: string
  versions: DossierVersion[]
  scenes: string[]
}
export type DossierItem = { entry: DossierEntry; version: DossierVersion }
export type DossierCatalog = ReturnType<typeof buildDossierCatalog>

const byNumber = new Intl.Collator('zh-CN', { numeric: true }).compare
const fold = (text: string) => text.normalize('NFKC').toLocaleLowerCase().trim()
const sceneNumber = (q: string) => /^(?:场次?|#)?\s*(\d+(?:[-–]\d+)?[a-z]?)$/iu.exec(q)?.[1]

function makeVersion(asset: DramaAsset, label: string, extraScenes: string[] = []): DossierVersion {
  const scenes = Array.from(new Set([
    ...asset.usages.map(usage => usage.sceneId), ...asset.states.flatMap(state => state.scenes), ...extraScenes,
  ].filter(Boolean))).sort(byNumber)
  return { asset, label, scenes, stage: '', outfitId: asset.id, features: asset.identityFeatures, search: '' }
}

function characterVersions(group: CharacterGroup, role: Owner | undefined, parent: Map<string, string>, states: Set<string>) {
  const looks = group.looks.filter(({ asset }) => isProductionAsset(asset) && !asset.userDeleted)
  const byId = new Map(looks.map(({ asset }) => [asset.id, asset]))
  return looks.map(({ asset, episodes }) => {
    const variant = asset.name === asset.sourceName && asset.variant ? asset.variant : asset.name
    const label = variant === group.name ? '基础造型' : variant
    const version = makeVersion(asset, label, episodes.flatMap(row => row.scenes.map(scene => scene.id)))
    // A new outfit inherits the age of its own source, not another card sharing a name.
    let origin = asset
    const seen = new Set([origin.id])
    let stage = origin.ageStage
    while (true) {
      const dep = origin.dependencies.length === 1 ? origin.dependencies[0].sourceId : undefined
      const nextId = dep || parent.get(origin.id)
      if (!nextId || seen.has(nextId)) break
      const next = byId.get(nextId)
      if (!next || stage && next.ageStage && next.ageStage !== stage) break
      if (origin.id === version.outfitId && states.has(origin.id)) version.outfitId = nextId
      seen.add(nextId)
      stage ||= next.ageStage
      origin = next
    }
    version.stage = stage || role?.ageStage || ''
    version.features ||= role?.identityFeatures
    return version
  })
}

export function buildDossierCatalog(doc: Pick<LibraryDocument, 'library' | 'skillSource' | 'sceneCanvases'>) {
  const { library } = doc
  const owners = new Map(library.cast?.map(role => [role.key, role]))
  const scenes = new Map(library.scenes.map(scene => [scene.id, scene.name]))
  const parent = new Map<string, string>()
  const states = new Set<string>()
  for (const supplement of library.supplements ?? []) {
    if (supplement.category !== 'character' || !supplement.lookOfId) continue
    parent.set(supplement.assetId, supplement.lookOfId)
    if (supplement.lookKind === 'state') states.add(supplement.assetId)
  }
  const categories: Record<DramaAssetCategory, DossierEntry[]> = { character: [], scene: [], prop: [] }
  const byAsset = new Map<string, DossierItem>()
  const byRole = new Map<string, DossierEntry>()
  const byScene = new Map<string, DossierItem[]>()

  function add(entry: DossierEntry) {
    if (!entry.versions.length) return
    categories[entry.category].push(entry)
    if (entry.roleKey) byRole.set(entry.roleKey, entry)
    const role = entry.role
    for (const version of entry.versions) {
      const { asset } = version
      const item = { entry, version }
      byAsset.set(asset.id, item)
      for (const id of version.scenes) {
        let group = byScene.get(id)
        if (!group) byScene.set(id, group = [])
        group.push(item)
      }
      version.search = fold([
        entry.name, version.label, version.stage, version.features, asset.canonicalName, asset.name, asset.subject,
        asset.variant, ...(asset.referenceAliases ?? []), role?.faction, role?.type, role?.occupation,
        ...asset.states.map(state => state.label), ...(asset.statePrompts?.map(state => state.label) ?? []),
        ...asset.usages.map(usage => usage.state), ...version.scenes.map(id => scenes.get(id)),
      ].join('\n'))
    }
    entry.scenes = [...new Set(entry.versions.flatMap(version => version.scenes))].sort(byNumber)
  }

  for (const group of buildCharacterGroups(doc, [])) {
    const roleKey = group.key.startsWith('role:') ? group.key.slice(5) : undefined
    const role = roleKey ? owners.get(roleKey) : undefined
    add({ id: group.key, category: 'character', name: group.name, role, roleKey, scenes: [],
      versions: characterVersions(group, role, parent, states) })
  }
  const active = library.assets.filter(asset => isProductionAsset(asset) && !asset.userDeleted)
  for (const category of ['scene', 'prop'] as const) {
    const families = buildSceneVariantGroups(active, library.scenes, category)
    const member = new Map(families.flatMap(group => group.versions.map(v => [v.asset.id, group] as const)))
    for (const asset of active) {
      if (asset.category !== category || byAsset.has(asset.id)) continue
      const group = member.get(asset.id)
      const versions = group ? group.versions.map(v => {
        const version = makeVersion(v.asset, v.label)
        if (!version.features && v.evidence.length) version.features = v.evidence.map(e => e.text).join(' · ')
        return version
      }) : [makeVersion(asset, asset.variant || asset.name)]
      add({ id: category + ':' + asset.id, name: group?.name || asset.name, category, versions, scenes: [] })
    }
  }
  return { categories, byAsset, byRole, byScene, scenes }
}

export function dossierFilter(entries: DossierEntry[], sceneNames: Map<string, string>) {
  if (entries.some(entry => entry.role?.faction)) {
    const options = [...new Set(entries.map(entry => entry.role?.faction || '未分阵营'))]
    return { name: '阵营', options: options.map(id => [id, id] as const) }
  }
  if (entries.some(entry => entry.role?.type)) {
    const options = [...new Set(entries.map(entry => entry.role?.type || '未分类'))]
    return { name: '角色类型', options: options.map(id => [id, id] as const) }
  }
  const options = [...new Set(entries.flatMap(entry => entry.scenes))].sort(byNumber)
  return { name: '场次', options: options.map(id => [id, sceneLabel(id, sceneNames)] as const) }
}

export function sceneLabel(id: string, names: Map<string, string>) {
  const name = names.get(id)
  return !name || name === id ? id : id + ' · ' + name
}

export function matchDossierVersions(entry: DossierEntry, filter: string, value: string, query: string) {
  if (value && filter === '阵营' && (entry.role?.faction || '未分阵营') !== value) return []
  if (value && filter === '角色类型' && (entry.role?.type || '未分类') !== value) return []
  const q = fold(query)
  const slate = sceneNumber(q)
  return entry.versions.filter(version => {
    if (value && filter === '场次' && !version.scenes.includes(value)) return false
    if (!q) return true
    if (slate) return version.scenes.some(id => fold(id) === slate)
      || fold(version.asset.name) === q || fold(version.stage) === q || fold(version.stage).startsWith(q + '岁')
    return version.search.includes(q) || version.scenes.some(id => fold(id).includes(q))
  })
}

/** Resolve a specific written state if a numbered scene or a state was searched.
 * Only a unique match can override the card's default. */
export function dossierFocus(version: DossierVersion, query: string, filteredScene = '') {
  const q = fold(query)
  const slate = sceneNumber(q)
  const scene = filteredScene || version.scenes.find(id => fold(id) === slate)
  const candidates = version.asset.statePrompts ?? []
  const exact = q && candidates.find(p => fold(p.label) === q)
  const matching = candidates.filter(p => scene
    ? version.asset.states.some(state => state.label === p.label && state.scenes.includes(scene))
    : !!q && fold(p.label).includes(q))
  const promptLabel = exact ? exact.label : matching.length === 1 ? matching[0].label : undefined
  return { scene, promptLabel }
}

export function characterRows(item: DossierItem) {
  const { entry, version } = item
  const stages = new Map<string, DossierVersion>()
  for (const candidate of entry.versions) {
    const prior = stages.get(candidate.stage)
    if (!prior || prior.asset.dependencies.length && !candidate.asset.dependencies.length) stages.set(candidate.stage, candidate)
  }
  const stageLooks = entry.versions.filter(v => v.stage === version.stage)
  const outfits = stageLooks.filter(v => v.asset.id === v.outfitId)
  const outfit = outfits.find(v => v.asset.id === version.outfitId) ?? version
  const states = stageLooks.filter(v => v.outfitId === outfit.asset.id && v.asset.id !== outfit.asset.id)
  const base = stages.get(version.stage) ?? outfit
  const hasWardrobe = outfits.some(v => isWardrobeEdit(v.asset))
  return { stages, outfits, outfit, states, base, hasWardrobe }
}
