import { applyIdentityRules, type IdentityRule } from './identity'
import { readCharacterRelations, type CharacterRelation } from './characterRelations'
import { ensureCharacterBases } from './characterBases'
import { importedPromptProfile, isUserPromptTemplate } from './importedPromptProfile'
import { continuityLabel } from './characterLook'
import { readPropProduction, type PropProduction } from './productionRules'
import { assetCardPrompt, wardrobeEditPrompt } from './wardrobeEdit'
import { restoreSceneSupplements, type SceneSupplement } from './sceneSupplements'
import { inspectDramaPromptText, type DramaPromptLanguage } from './promptLanguage'
import { arrayField as list, objectField as object } from './draftFields'
import { importedVisualProfile, updateVisualAnalysis } from './visualAnalysis'
import type { DramaVisualProfile } from './visualProfile'

export type DramaAssetCategory = 'character' | 'scene' | 'prop'

export interface DramaUsage {
  sceneId: string
  sceneName: string
  fragment: string
  roleKey: string
  roleName: string
  fit: string
  state: string
  quote?: string
}

export interface DramaDependency {
  sourceId: string | null
  sourceName: string
  editPrompt: string
  editKind?: 'wardrobe'
}

export interface DramaStatePrompt {
  label: string
  prompt: string
  negativePrompt?: string
  editPrompt?: string
  promptLanguage?: DramaPromptLanguage
}

export interface DramaAsset {
  id: string
  category: DramaAssetCategory
  canonicalName: string
  referenceAliases?: string[]
  name: string
  prompt: string
  sourcePrompt: string
  /** Explicit edits are kept by writer and state, separate from the imported card and generation history. */
  studio?: import('./studioPrompt').StudioBook
  writingProfile?: import('./originalBreakdownMerge').PromptProfile
  /** Source of the imported text, distinct from a later accepted rewrite. */
  importedWritingProfile?: import('./originalBreakdownMerge').PromptProfile
  sourceName: string
  subject: string
  subjectId: string
  /** Kept separate until the user resolves ambiguous matches in the library. */
  identityReview?: { candidateIds: string[]; reason: string; originalName: string }
  variant: string
  scope: string
  isLead: boolean
  usages: DramaUsage[]
  dependencies: DramaDependency[]
  /** Unconfirmed choices from the breakdown. Never part of the image prompt or wardrobe history. */
  outfitSuggestions?: string[]
  states: { label: string; scenes: string[] }[]
  statePrompts?: DramaStatePrompt[]
  propProduction?: PropProduction
  archived: boolean
  /** Unlike an omitted import row, an explicitly removed asset must stay off the board on refresh. */
  userDeleted?: true
  /** User-authored production notes are separate from prompts and image edits. */
  productionNote?: string
  visualProfile?: DramaVisualProfile
  ageStage?: string
  identityFeatures?: string
}

export interface DramaScene {
  id: string
  name: string
  fragments: string[]
  /** A user-entered scene can be selected again before it appears in an imported script. */
  manual?: true
}

export function assetNeedsWriting(asset: DramaAsset) {
  return !asset.prompt.trim() || asset.dependencies.some(d => !d.editPrompt.trim())
}

/** Read from the current editable body so imports, legacy projects and subsequent edits agree. */
export function dramaAssetPromptVersions(asset: DramaAsset) {
  return inspectDramaPromptText(assetCardPrompt(asset))
}

export interface DramaCastRole {
  key: string
  name: string
  type: string
  intro?: string
  occupation?: string
  faction?: string
  ageStage?: string
  identityFeatures?: string
}

export interface DramaLibrary {
  version: 1
  title: string
  assets: DramaAsset[]
  scenes: DramaScene[]
  todos?: string[]
  identityRules?: IdentityRule[]
  identityIssues?: string[]
  supplements?: SceneSupplement[]
  cast?: DramaCastRole[]
  characterRelations?: CharacterRelation[]
  visualProfile?: DramaVisualProfile
}

const categories = { character: '人物资产', scene: '场景资产', prop: '道具资产' } as const
const kinds = Object.keys(categories) as DramaAssetCategory[]
type JsonObject = Record<string, unknown>

function check(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

function text(value: unknown, field: string): string {
  check(typeof value === 'string' && value.trim(), field + ' 应为非空文本')
  return value
}

function words(value: unknown, field: string): string[] {
  return list(value, field).map((v, index) => text(v, `${field}[${index}]`))
}

function optionalText(value: unknown, field: string): string {
  if (value == null) return ''
  check(typeof value === 'string', field + ' 应为文本')
  return value
}

// Inventory rows can carry concrete changes before a writer supplies edit_prompt.
// Keep these facts on the dependency and leave the image prompt pending.
function inventoryLookChanges(value: unknown, name: string) {
  const changes = Array.isArray(value) ? value : [value]
  return changes.map(item => continuityLabel(optionalText(item, name + '.changes').trim()))
    .filter(change => change && !/^(?:没有变化|沿用原造型|待确认|待定|剧本未交代)[。.]?$/u.test(change))
    .join('\n')
}

export function readStatePrompts(value: unknown, name: string): DramaStatePrompt[] {
  const labels = new Set<string>()
  return list(value, name + '.state_prompts').map(entry => {
    const item = object(entry, name + '.state_prompts')
    const label = text(item.label, name + ' 状态名称').trim()
    check(!labels.has(label), name + ' 的写词状态重名：' + label)
    labels.add(label)
    const language = item.promptLanguage
    check(language === undefined || language === 'en' || language === 'zh', name + ' 的状态提示词语言无效')
    return { label, prompt: text(item.prompt, name + ' 状态提示词'),
      ...(item.negativePrompt !== undefined && { negativePrompt: text(item.negativePrompt, name + ' 状态负向词') }),
      ...(item.editPrompt !== undefined && { editPrompt: text(item.editPrompt, name + ' 状态编辑词') }),
      ...(language && { promptLanguage: language }) }
  })
}

function assetKey(category: DramaAssetCategory, name: string) {
  return category + ':' + name
}

function displayParts(name: string) {
  const match = /^(.+?)[（(]([^()（）]+)[)）]$/u.exec(name)
  return match ? { subject: match[1].trim(), variant: match[2].trim() } : { subject: name, variant: '' }
}

/** Source order, including scene_index for flashbacks and multi-episode projects, determines each suffix. */
function nameAssets(assets: DramaAsset[]) {
  const groups = new Map<string, DramaAsset[]>()
  for (const a of assets) {
    const group = groups.get(a.subjectId) ?? []
    group.push(a)
    groups.set(a.subjectId, group)
  }
  for (const group of groups.values()) {
    const bases = group.map(a => group.length === 1 ? a.subject : a.subject + (a.usages[0]?.sceneId ?? '（仅作参考）'))
    for (let i = 0; i < group.length; i++) {
      const a = group[i]
      let label = bases[i]
      const same = group.filter((_, j) => bases[j] === label)
      if (same.length > 1) {
        const distinct = a.variant && same.every(b => a === b || b.variant !== a.variant)
        label += '（' + (distinct ? a.variant : a.canonicalName) + '）'
      }
      a.name = a.sourceName = label
    }
  }
}

/** Parse and validate a complete master-table snapshot before applying any edits to the library. */
export function importDramaMasterTable(input: unknown, previous?: DramaLibrary | null, analysisOnly = false): DramaLibrary {
  if (typeof input === 'string') {
    try { input = JSON.parse(input.replace(/^\uFEFF/, '')) }
    catch { throw new Error('无法解析 JSON，请选择全场次总表工作稿。') }
  }
  const data = object(input, '工作稿')
  const meta = object(data.meta ?? {}, 'meta')
  const pools = object(data.assets, 'assets')
  const versions = object(data.asset_versions ?? {}, 'asset_versions')
  const canon = object(data.canon ?? {}, 'canon')
  const aliases = new Map<string, string>()
  for (const kind of ['scene', 'prop'] as const) {
    for (const [alias, name] of Object.entries(object(canon[kind] ?? {}, 'canon.' + kind))) {
      aliases.set(assetKey(kind, alias), text(name, 'canon.' + kind))
    }
  }

  const roles = new Map<string, Omit<DramaCastRole, 'key'> & { reference: string }>()
  const excerpt = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 240) : ''
  for (const entry of list(data.roles, 'roles')) {
    const role = object(entry, 'roles')
    const key = text(role.key, 'role.key')
    check(!roles.has(key), '角色编号重复：' + key)
    const intro = excerpt(role.intro)
    const occupation = excerpt(role.occupation) || excerpt(role.profession) || excerpt(role.job)
    const faction = excerpt(role.faction)
    const identityFeatures = excerpt(role.identity_features)
    const ageStage = excerpt(role.age_stage)
    roles.set(key, { name: text(role.name, 'role.name'), type: optionalText(role.type, 'role.type'),
      ...(faction && { faction }), ...(identityFeatures && { identityFeatures }), ...(ageStage && { ageStage }),
      reference: optionalText(role.reference_image, 'reference_image'), ...(intro && { intro }), ...(occupation && { occupation }) })
  }

  const assets: DramaAsset[] = []
  const byName = new Map<string, DramaAsset>()
  const versionById = new Map<string, JsonObject>()
  const prior = previous?.assets ?? []
  const manualIds = new Set(previous?.identityRules?.filter(r => r.kind === 'split').map(r => r.targetId))
  const sourceAssets = prior.filter(a => !manualIds.has(a.id))
  const priorByName = new Map<string, DramaAsset>()
  for (const asset of sourceAssets) {
    const key = assetKey(asset.category, asset.canonicalName)
    // Old script rows belong to the retired ID. A recreated namesake replays its own chosen scenes via supplements.
    const current = priorByName.get(key)
    if (!current || (!current.userDeleted && (asset.userDeleted || !asset.archived))) priorByName.set(key, asset)
  }
  const reserved = new Set(prior.map(a => a.id))
  const matched = new Map<string, DramaAsset>()
  for (const kind of kinds) {
    const category = categories[kind]
    const versionMap = object(versions[category] ?? {}, 'asset_versions.' + category)
    const rows = list(pools[category], 'assets.' + category).map((item, i) => {
      const path = `assets.${category}[${i}]`
      const row = list(item, path)
      check(row.length === 3, path + ' 每行需要名称、出场范围和提示词')
      const name = text(row[0], category + '名称')
      check(typeof row[1] === 'string', name + ' 出场范围应为文本')
      return { name, scope: row[1], prompt: analysisOnly && row[2] === '' ? '' : text(row[2], name + ' 提示词') }
    })
    const names = new Set(rows.map(r => r.name))
    for (const key of Object.keys(versionMap)) check(names.has(key), '未登记版本资产：' + key)
    for (const [aliasKey, canonical] of aliases) {
      if (aliasKey.startsWith(kind + ':')) {
        check(names.has(canonical), '别名指向未登记资产：' + canonical)
        const alias = aliasKey.slice(kind.length + 1)
        check(!names.has(alias) || alias === canonical, '同名资产和别名归属冲突：' + alias)
      }
    }
    for (const { name, scope, prompt } of rows) {
      const key = assetKey(kind, name)
      check(!byName.has(key), category + ' 标准名重复：' + name)
      // Only an explicit, unambiguous source alias can carry a renamed asset's old ID.
      const candidates = sourceAssets.filter(a => a.category === kind && priorByName.get(assetKey(kind, a.canonicalName)) === a &&
        !names.has(a.canonicalName) && aliases.get(assetKey(kind, a.canonicalName)) === name)
      const old = priorByName.get(key) ?? (candidates.length === 1 ? candidates[0] : undefined)
      const base = 'drama-' + kind + '-' + encodeURIComponent(name)
      let id = old?.id ?? base
      if (!old) for (let n = 2; reserved.has(id); n++) id = base + '-' + n
      reserved.add(id)
      if (old) matched.set(id, old)
      const spec = object(Object.prototype.hasOwnProperty.call(versionMap, name) ? versionMap[name] : {}, name + ' 版本')
      const parts = displayParts(name)
      const family = optionalText(spec.family, name + '.family')
      const writer = prompt.trim() ? importedPromptProfile(meta, category, name) : undefined
      const referenceAliases = [...aliases].flatMap(([typed, canonical]) =>
        typed.startsWith(kind + ':') && canonical === name && typed !== key ? [typed.slice(kind.length + 1)] : [])
      const asset: DramaAsset = {
        id, category: kind, canonicalName: name, scope, prompt, sourcePrompt: prompt, name, sourceName: name,
        ...(writer?.mode === 'external' && { importedWritingProfile: writer }),
        ...(spec.state_prompts !== undefined && { statePrompts: readStatePrompts(spec.state_prompts, name) }),
        ...(referenceAliases.length ? { referenceAliases } : {}),
        subject: family || parts.subject, subjectId: assetKey(kind, family || parts.subject),
        variant: optionalText(spec.variant, name + '.variant') || parts.variant, isLead: false,
        usages: [], dependencies: [], archived: false, states: list(spec.states ?? [], name + '.states').map(item => {
          const state = object(item, name + '.states')
          return { label: text(state.label, name + '.states.label'), scenes: words(state.scenes, name + '.states.scenes') }
        }),
      }
      assets.push(asset)
      byName.set(key, asset)
      versionById.set(id, spec)
    }
  }

  function get(kind: DramaAssetCategory, name: string) {
    const a = byName.get(assetKey(kind, aliases.get(assetKey(kind, name)) ?? name))
    check(a, categories[kind] + '中找不到「' + name + '」')
    return a
  }
  const sceneMap = new Map<string, DramaScene>()
  const explicitFragments = new Set<string>()
  function makeScene(id: string, name: string, fragments: string[]) {
    check(!sceneMap.has(id), '场次重复：' + id)
    check(new Set(fragments).size === fragments.length, '场内片段重复：' + id)
    const scene = { id, name, fragments }
    sceneMap.set(id, scene)
    if (fragments.length) explicitFragments.add(id)
    return scene
  }
  function usage(scene: DramaScene, fragment: string): DramaUsage {
    return { sceneId: scene.id, sceneName: scene.name, fragment, roleKey: '', roleName: '', fit: '', state: '' }
  }
  const noProps = new Set(['无', '无（本场以对白为主）', meta.no_prop_label])
  function recordItems(row: JsonObject, ref: DramaUsage, path: string, required = false) {
    for (const [kind, field] of [['scene', 'scenes'], ['prop', 'props']] as const) {
      const names = words(required ? row[field] : row[field] ?? [], path + '.' + field)
      for (const name of new Set(names)) {
        if (kind === 'prop' && noProps.has(name) && !byName.has(assetKey(kind, name)) && !aliases.has(assetKey(kind, name))) continue
        const asset = get(kind, name)
        if (!asset.usages.includes(ref)) asset.usages.push(ref)
      }
    }
  }
  for (const [index, entry] of list(data.scene_index ?? [], 'scene_index').entries()) {
    const path = `scene_index[${index}]`
    const row = object(entry, path)
    const scene = makeScene(text(row.sc, 'sc'), text(row.scname, 'scname'), words(row.fragments ?? [], path + '.fragments'))
    recordItems(row, usage(scene, ''), path)
    for (const [i, item] of list(row.public_fragments ?? [], path + '.public_fragments').entries()) {
      const fragmentPath = `${path}.public_fragments[${i}]`
      const pub = object(item, fragmentPath)
      const fragment = text(pub.fragment, 'fragment')
      check(scene.fragments.includes(fragment), scene.id + ' 未登记公共片段：' + fragment)
      recordItems(pub, usage(scene, fragment), fragmentPath)
    }
  }
  const indexed = sceneMap.size > 0
  for (const [index, entry] of list(data.rows, 'rows').entries()) {
    const path = `rows[${index}]`
    const row = object(entry, path)
    const roleKey = text(row.role_key, 'role_key')
    const role = roles.get(roleKey)
    check(role, '未登记角色：' + roleKey)
    const id = text(row.sc, 'sc')
    const label = text(row.scname, 'scname')
    const [base, ...parts] = label.split(' · ')
    const fragment = parts.join(' · ')
    check(!indexed || sceneMap.has(id), '场次底账中找不到 ' + id)
    const scene = sceneMap.get(id) ?? makeScene(id, base, [])
    if (explicitFragments.has(id)) check(scene.fragments.includes(fragment), id + ' 未登记片段：' + label)
    else if (fragment && !scene.fragments.includes(fragment)) scene.fragments.push(fragment)
    const ref = { ...usage(scene, fragment), roleKey, roleName: role.name, fit: text(row.fit, 'fit'), state: text(row.state, 'state') }
    get('character', text(row.asset, 'asset')).usages.push(ref)
    recordItems(row, ref, path, true)
  }

  const scenes = [...sceneMap.values()]
  if (!indexed) scenes.sort((a, b) => a.id.localeCompare(b.id, 'zh-CN', { numeric: true }))
  const rank = new Map(scenes.map((s, i) => [s.id, i]))
  function usageRank(a: DramaUsage, b: DramaUsage) {
    const sceneDiff = rank.get(a.sceneId)! - rank.get(b.sceneId)!
    if (sceneDiff) return sceneDiff
    const fragments = sceneMap.get(a.sceneId)!.fragments
    return fragments.indexOf(a.fragment) - fragments.indexOf(b.fragment)
  }
  const ownersById = new Map<string, Set<string>>()
  const evidence = new Map<string, { fragment: string; names: string[]; quote: string }[]>()
  const evidenceByScene = { ...object(data.dopi_partial_source_check ?? {}, 'dopi_partial_source_check'), ...object(data.source_check ?? {}, 'source_check') }
  const characterRelations = readCharacterRelations(meta.character_relations, new Set(roles.keys()), new Set(sceneMap.keys()), evidenceByScene)
  for (const [sc, entries] of Object.entries(evidenceByScene)) {
    const scenePath = `source_check[${JSON.stringify(sc)}]`
    evidence.set(sc, list(entries, scenePath).map((entry, index) => {
      const path = `${scenePath}[${index}]`
      const item = object(entry, path)
      const cast = Object.entries(object(item.cast ?? {}, path + '.cast')).map(([key, n]) =>
        assetKey('character', text(n, `${path}.cast[${JSON.stringify(key)}]`)))
      const names = [...cast, ...words(item.scenes ?? [], path + '.scenes').map(n => assetKey('scene', n)),
        ...words(item.props ?? [], path + '.props').map(n => assetKey('prop', n))]
      return { quote: text(item.quote, path + '.quote'), names, fragment: optionalText(item.fragment, path + '.fragment') }
    }))
  }
  for (const a of assets) {
    a.usages.sort(usageRank)
    if (evidence.size) a.usages = a.usages.map(u => {
      const quotes = (evidence.get(u.sceneId) ?? []).filter(e => (!e.fragment || e.fragment === u.fragment) && e.names.includes(assetKey(a.category, a.canonicalName)))
      return quotes.length ? { ...u, quote: [...new Set(quotes.map(e => e.quote))].join('\n') } : u
    })
    for (const state of a.states) for (const id of state.scenes) {
      check(a.usages.some(u => u.sceneId === id), a.canonicalName + ' 的状态引用未使用此资产的场次：' + id)
    }
    if (a.category === 'prop') {
      const production = readPropProduction(versionById.get(a.id)?.production, a.usages.some(u => !!u.quote))
      if (production) {
        const saved = matched.get(a.id)?.propProduction
        a.propProduction = saved?.decision ? { ...production, decision: saved.decision, hostId: saved.hostId } : production
      }
    }
    if (a.category !== 'character') continue
    const spec = versionById.get(a.id)!
    const stage = excerpt(spec.age_stage)
    const features = excerpt(spec.identity_features)
    if (stage) a.ageStage = stage
    if (features) a.identityFeatures = features
    const owners = new Set(a.usages.map(u => u.roleKey))
    if (spec.role_key !== undefined) {
      const key = text(spec.role_key, 'asset_versions.role_key')
      check(roles.has(key) && (!owners.size || owners.has(key)), a.canonicalName + ' 的角色归属不一致')
      owners.add(key)
    }
    ownersById.set(a.id, owners)
    if (owners.size === 1) {
      const [key] = owners
      const role = roles.get(key)!
      a.subject = optionalText(spec.family, 'family') || role.name
      a.subjectId = 'role:' + key
      a.isLead = role.type === '主角'
      if (!a.ageStage && role.ageStage) a.ageStage = role.ageStage
      if (!a.identityFeatures && role.identityFeatures) a.identityFeatures = role.identityFeatures
    }
  }

  function link(target: DramaAsset, source: DramaAsset | undefined, sourceName: string, editPrompt: string, editKind?: 'wardrobe') {
    check(target.id !== source?.id, target.canonicalName + ' 的参考图不能指向自身')
    check(!target.dependencies.length, target.canonicalName + ' 重复指定制作依赖')
    target.dependencies.push({ sourceId: source?.id ?? null, sourceName, editPrompt, ...(editKind && { editKind }) })
  }
  for (const [name, item] of Object.entries(object(data.look_edits ?? {}, 'look_edits'))) {
    const spec = object(item, 'look_edits.' + name)
    const target = get('character', name)
    const sourceName = text(spec.source_asset, name + '.source_asset')
    const source = byName.get(assetKey('character', sourceName))
    const owners = ownersById.get(target.id)!
    const [key] = owners
    check(owners.size === 1 && (source
      ? ownersById.get(source.id)?.size === 1 && ownersById.get(source.id)?.has(key)
      : roles.get(key)?.reference === sourceName), name + ' 找不到同一角色的参考图：' + sourceName)
    if (source) {
      const targetVersion = versionById.get(target.id)
      if (source.ageStage && !excerpt(targetVersion?.age_stage)) target.ageStage = source.ageStage
      if (source.identityFeatures && !excerpt(targetVersion?.identity_features)) target.identityFeatures = source.identityFeatures
    }
    const pending = analysisOnly && !target.sourcePrompt &&
      (spec.edit_prompt == null || typeof spec.edit_prompt === 'string' && !spec.edit_prompt.trim())
    const changes = pending ? inventoryLookChanges(spec.changes, name)
      : spec.edit_prompt ?? spec.changes ?? (spec.edit_kind === 'wardrobe' ? target.sourcePrompt : undefined)
    const edit = Array.isArray(changes) ? words(changes, 'changes').join('\n') : changes
    link(target, source, sourceName, analysisOnly && !edit ? '' : text(edit, name + '.edit_prompt'),
      spec.edit_kind === 'wardrobe' ? 'wardrobe' : undefined)
    // A cards-only project does not keep the original writing document.
    if (Array.isArray(spec.outfit_suggestions)) {
      const options = spec.outfit_suggestions.slice(0, 4).filter((v): v is string => typeof v === 'string' && v.length <= 48)
      if (options.length >= 2) target.outfitSuggestions = options
    }
    if (!analysisOnly) {
      const outfit = wardrobeEditPrompt(target)
      if (outfit) {
        if (target.dependencies[0].editPrompt !== outfit) target.dependencies[0].editKind = 'wardrobe'
        target.dependencies[0].editPrompt = outfit
        if (!isUserPromptTemplate(target.importedWritingProfile) || !target.prompt.trim())
          target.prompt = target.sourcePrompt = outfit
      }
    }
  }
  for (const [name, item] of Object.entries(object(data.prop_edits ?? {}, 'prop_edits'))) {
    const spec = object(item, 'prop_edits.' + name)
    const source = get('character', text(spec.person_asset, 'person_asset'))
    link(get('prop', name), source, source.canonicalName, analysisOnly && !spec.edit_prompt ? '' : text(spec.edit_prompt, name + '.edit_prompt'))
  }
  for (const a of assets) {
    const spec = versionById.get(a.id)!
    if (spec.source_asset === undefined && spec.edit_prompt === undefined) continue
    check(a.category !== 'character', '人物造型的编辑依赖应登记在 look_edits')
    const source = get(a.category, text(spec.source_asset, 'source_asset'))
    link(a, source, source.canonicalName, analysisOnly && !spec.edit_prompt ? '' : text(spec.edit_prompt, a.canonicalName + '.edit_prompt'))
  }
  const byId = new Map(assets.map(a => [a.id, a]))
  const visited = new Set<string>()
  for (const a of assets) {
    const path = new Set<string>()
    let current: DramaAsset | undefined = a
    while (current && !visited.has(current.id)) {
      check(!path.has(current.id), '制作依赖出现循环：' + current.canonicalName)
      path.add(current.id)
      current = byId.get(current.dependencies[0]?.sourceId ?? '')
    }
    for (const id of path) visited.add(id)
  }
  nameAssets(assets)
  const merged = assets.map(a => {
    const old = matched.get(a.id)
    if (!old) return a
    if (old.userDeleted) return old
    const dependencies = old.writingProfile ? a.dependencies.map(dep => {
      const previousDep = old.dependencies.find(d => d.sourceId === dep.sourceId && d.sourceName === dep.sourceName)
      return previousDep ? { ...dep, editPrompt: previousDep.editPrompt, ...(previousDep.editKind && { editKind: previousDep.editKind }) } : dep
    }) : a.dependencies
    // A previously generated wardrobe edit can still have the legacy portrait as
    // both prompt fields. Keep the approved outfit, without marking the legacy portrait as a manual override.
    const retainedOutfit = old.writingProfile && !isUserPromptTemplate(old.writingProfile) && old.prompt === old.sourcePrompt
      ? wardrobeEditPrompt({ ...old, dependencies }) : undefined
    const name = old.name === old.sourceName ? a.name : old.name
    const referenceAliases = [...new Set([...(a.referenceAliases ?? []), ...(old.referenceAliases ?? []), old.name, old.canonicalName, old.sourceName]
      .filter(alias => !!alias && alias !== name && alias !== a.canonicalName && alias !== a.sourceName))]
    const result = { ...old, ...a, dependencies, name, statePrompts: old.writingProfile ? old.statePrompts : a.statePrompts, ...(referenceAliases.length ? { referenceAliases } : {}),
      prompt: old.writingProfile || old.prompt !== old.sourcePrompt ? old.prompt : a.prompt,
      sourcePrompt: old.writingProfile ? old.sourcePrompt : a.sourcePrompt }
    if (!a.importedWritingProfile) delete result.importedWritingProfile
    if (retainedOutfit) {
      result.prompt = result.sourcePrompt = retainedOutfit
      result.dependencies = [{ ...dependencies[0], editKind: 'wardrobe', editPrompt: retainedOutfit }]
    }
    return result
  })
  for (const old of prior) if (!byId.has(old.id)) merged.push({ ...old, archived: true })
  const visualProfile = updateVisualAnalysis(previous?.visualProfile, importedVisualProfile(meta.visual_profile))
  return ensureCharacterBases(applyIdentityRules(restoreSceneSupplements({
    version: 1, title: optionalText(meta.title, 'meta.title') || previous?.title || '全剧资产',
    cast: [...roles].map(([key, { reference: _reference, ...role }]) => ({ key, ...role })),
    ...(visualProfile && { visualProfile }),
    ...(characterRelations.length ? { characterRelations } : {}),
    assets: merged, scenes, todos: words(meta.todos ?? [], 'meta.todos'), identityRules: previous?.identityRules,
  }, previous?.supplements, data.dopi_asset_supplements)), previous, analysisOnly)
}
