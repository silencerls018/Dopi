import { importDramaMasterTable, type DramaAssetCategory } from '../shared/drama/model'
import { mergeBreakdownUnit, type PromptProfile, type RawProject } from '../shared/drama/originalBreakdownMerge'
import { splitBreakdownUnits, type BreakdownUnit } from '../shared/drama/originalBreakdownUnits'
import type { DramaSkillSource } from '../shared/dramaSkill'

const categories = { character: '人物资产', scene: '场景资产', prop: '道具资产' } as const
const dictionary = (value: unknown) => (value || {}) as RawProject
const records = (value: unknown) => (value || []) as RawProject[]
const keyOf = (kind: DramaAssetCategory, name: string) => JSON.stringify([kind, name])
const normalize = (s: string) => s.replace(/\s+/gu, ' ').trim()

function sceneUnits(raw: RawProject, ids: string[], units: BreakdownUnit[]) {
  const entries = new Map(records(raw.scene_index).map(s => [s.sc, s]))
  const checks = { ...dictionary(raw.dopi_partial_source_check), ...dictionary(raw.source_check) }
  const normalized = units.map(unit => normalize(unit.text))
  const result = new Map<string, BreakdownUnit>()
  ids.forEach((id, index) => {
    const heading = entries.get(id)?.source_heading
    const quotes = records(checks[id]).map(row => normalize(String(row.quote)))
    const matches = units.filter((u, i) => heading ? u.label === heading : quotes.length > 0 && quotes.every(q => normalized[i].includes(q)))
    if (matches.length === 1) result.set(id, matches[0])
    else if (ids.length === units.length) result.set(id, units[index])
  })
  return result
}

/** Replacing one scene must retire its obsolete assets while retaining every still-required production reference. */
export function mergeScopedAnalysis(oldSource: DramaSkillSource, addition: RawProject, selectedUnits: BreakdownUnit[], projectUnits: BreakdownUnit[], profile: PromptProfile) {
  const old = importDramaMasterTable(oldSource.raw)
  const incoming = importDramaMasterTable(addition)
  const prior = structuredClone(oldSource.raw)
  const selected = new Set(incoming.scenes.map(s => s.id))
  const oldIds = old.scenes.map(s => s.id)
  const oldUnits = oldSource.script?.trim() ? splitBreakdownUnits(oldSource.script) : []
  const oldByScene = sceneUnits(prior, oldIds, oldUnits)
  const newByScene = sceneUnits(addition, [...selected], selectedUnits)
  for (const id of selected) {
    const oldUnit = oldByScene.get(id), newUnit = newByScene.get(id)
    if (oldUnit?.episode && newUnit?.episode && oldUnit.episode !== newUnit.episode) {
      throw new Error('场号 ' + id + ' 已属于另一集，请使用全剧唯一的集场号。')
    }
  }
  const incomingKeys = new Set(incoming.assets.map(a => keyOf(a.category,a.canonicalName)))
  const oldById = new Map(old.assets.map(a => [a.id,a]))
  const previousInputs = new Set(old.assets.flatMap(a => a.dependencies.map(dependency => dependency.sourceId)))
  const outsideSelection = new Set<string>()
  const keepWithReferences = (id: string) => {
    if (outsideSelection.has(id)) return
    const asset = oldById.get(id)
    if (!asset) return
    outsideSelection.add(id)
    for (const dependency of asset.dependencies) if (dependency.sourceId) keepWithReferences(dependency.sourceId)
  }
  for (const asset of old.assets) {
    const standalone = !asset.usages.length && !previousInputs.has(asset.id)
    if (standalone || asset.usages.some(u => !selected.has(u.sceneId))) keepWithReferences(asset.id)
  }
  const referenced = new Set(old.assets.filter(a => outsideSelection.has(a.id)).map(a => keyOf(a.category,a.canonicalName)))
  const retained = new Set(old.assets.map(a => keyOf(a.category,a.canonicalName)).filter(key => referenced.has(key) || incomingKeys.has(key)))
  const byKey = new Map(old.assets.map(a => [keyOf(a.category,a.canonicalName),a]))
  const meta = dictionary(prior.meta)
  prior.meta = meta
  const profiles = dictionary(meta.asset_prompt_profiles)
  for (const kind of Object.keys(categories) as DramaAssetCategory[]) {
    const cat = categories[kind]
    const pools = dictionary(prior.assets)
    const specs = dictionary(dictionary(prior.asset_versions)[cat])
    const aliases = dictionary(dictionary(prior.canon)[kind])
    const perAssetProfiles = dictionary(profiles[cat])
    pools[cat] = (pools[cat] as string[][]).filter(([name]) => retained.has(keyOf(kind,name))).map(row => {
      const asset = byKey.get(keyOf(kind,row[0]))!
      if (!asset.usages.some(u => selected.has(u.sceneId))) return row
      const outside = [...new Set(asset.usages.filter(u => !selected.has(u.sceneId)).map(u => u.sceneId))]
      const scope = outside.length ? '场次 ' + outside.join('、') : incomingKeys.has(keyOf(kind,row[0])) ? '' : '仅作参考'
      // If a base costume loses its sole on-screen usage, retain explicit ownership for dependent looks.
      if (kind === 'character' && referenced.has(keyOf(kind,row[0])) && !outside.length && asset.subjectId.startsWith('role:')) {
        const versions = dictionary(prior.asset_versions)
        prior.asset_versions = versions
        versions[cat] = specs
        specs[row[0]] = { ...dictionary(specs[row[0]]), role_key: asset.subjectId.slice(5) }
      }
      return [row[0],scope,row[2]]
    })
    for (const [name, value] of Object.entries(specs)) {
      if (!referenced.has(keyOf(kind,name))) { delete specs[name]; continue }
      const spec = dictionary(value)
      if (Array.isArray(spec.states)) spec.states = records(spec.states).map(state => ({ ...state,
        scenes: (state.scenes as string[]).filter(id => !selected.has(id)) })).filter(state => state.scenes.length)
    }
    for (const [alias, target] of Object.entries(aliases)) if (!retained.has(keyOf(kind,String(target)))) delete aliases[alias]
    for (const name of Object.keys(perAssetProfiles)) if (!retained.has(keyOf(kind,name))) delete perAssetProfiles[name]
    const keyedMaps: RawProject[] = []
    if (kind === 'character') keyedMaps.push(dictionary(prior.look_edits),dictionary(prior.looks))
    if (kind === 'prop') keyedMaps.push(dictionary(prior.prop_edits))
    for (const map of keyedMaps) for (const name of Object.keys(map)) if (!referenced.has(keyOf(kind,name))) delete map[name]
  }
  const oldIndex = records(prior.scene_index).length ? records(prior.scene_index) : old.scenes.map(s => ({ sc:s.id, scname:s.name }))
  prior.scene_index = oldIndex.filter(s => !selected.has(String(s.sc)))
  prior.rows = records(prior.rows).filter(row => !selected.has(String(row.sc)))
  for (const key of ['source_check','dopi_partial_source_check']) {
    prior[key] = Object.fromEntries(Object.entries(dictionary(prior[key])).filter(([id]) => !selected.has(id)))
  }
  if (meta.character_relations) meta.character_relations = records(meta.character_relations).filter(r => !selected.has(String(r.sceneId)))
  const retainedRoles = new Set(records(prior.rows).map(row => row.role_key))
  for (const r of records(meta.character_relations)) { retainedRoles.add(r.from); retainedRoles.add(r.to) }
  for (const a of old.assets) if (outsideSelection.has(a.id) && a.subjectId.startsWith('role:')) retainedRoles.add(a.subjectId.slice(5))
  const priorCast = new Set(records(oldSource.raw.rows).map(row => row.role_key))
  prior.roles = records(prior.roles).filter(r => !priorCast.has(r.key) || retainedRoles.has(r.key))

  const { raw } = mergeBreakdownUnit(prior, addition, selectedUnits.map(u => u.text).join(''), profile)
  // The addition is already validated: retain its actual per-asset writing profiles for newly authored prompts.
  const mergedMeta = dictionary(raw.meta)
  const mergedProfiles = dictionary(mergedMeta.asset_prompt_profiles)
  const addedMeta = dictionary(addition.meta)
  const incomingProfiles = dictionary(addedMeta.asset_prompt_profiles)
  for (const asset of incoming.assets) {
    if (retained.has(keyOf(asset.category,asset.canonicalName))) continue
    const cat = categories[asset.category]
    const applied = dictionary(incomingProfiles[cat])[asset.canonicalName] ?? addedMeta.prompt_profile ?? profile
    const entries = dictionary(mergedProfiles[cat])
    if (JSON.stringify(applied) !== JSON.stringify(mergedMeta.prompt_profile)) {
      Object.defineProperty(entries, asset.canonicalName, { value: applied, configurable:true, writable:true, enumerable:true })
      mergedProfiles[cat] = entries
    } else delete entries[asset.canonicalName]
  }

  const finalUnits = new Map([...oldByScene,...newByScene])
  const sceneOrder = [...oldIds]
  const presentOrder = projectUnits.flatMap(current => [...finalUnits].filter(([,u]) =>
    u.label === current.label && u.episode === current.episode).map(([id]) => id))
  for (const id of selected) {
    if (sceneOrder.includes(id)) continue
    const pos = presentOrder.indexOf(id)
    const following = pos < 0 ? undefined : presentOrder.slice(pos + 1).find(next => sceneOrder.includes(next))
    const previous = pos < 0 ? undefined : presentOrder.slice(0,pos).reverse().find(prev => sceneOrder.includes(prev))
    const index = following ? sceneOrder.indexOf(following) : previous ? sceneOrder.indexOf(previous) + 1 : sceneOrder.length
    sceneOrder.splice(index, 0, id)
  }
  const rank = new Map(sceneOrder.map((id,i) => [id,i]))
  records(raw.scene_index).sort((a,b) => rank.get(String(a.sc))! - rank.get(String(b.sc))!)
  const verified = raw.source_check && (oldSource.sourceChecked || oldIds.every(id => selected.has(id)))
  const coverage = sceneOrder.map(id => finalUnits.get(id))
  const script = verified && coverage.every(u => u !== undefined) ? [...new Set(coverage)].map(u => u!.text.trimEnd()).join('\n\n') : ''
  return { raw, script }
}
