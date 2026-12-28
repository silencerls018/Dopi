import { applyGeneratedLooks } from './characterBases'
import { extractVisualProfile, importedVisualProfile, updateVisualAnalysis } from './visualAnalysis'
import { isVisualWriter } from './visualProfile'
import { importDramaMasterTable } from './model'
import { readCharacterRelations } from './characterRelations'
import { singleSceneSource } from './originalBreakdownUnits'
import { arrayField as items, objectField as record } from './draftFields'

export { record }

export type RawProject = Record<string, unknown>
export class MissingSceneQuote extends Error {
  constructor(readonly scene: string, readonly entry: number, readonly quote: string) {
    super(`本段原文中找不到第 ${scene} 场摘句（source_check[${JSON.stringify(scene)}][${entry}].quote）：` +
      quote.replace(/\s+/gu, ' ').trim() + '。请从本段剧本原文直接复制对应的连续原句，替换该字段。')
  }
}
export type PromptProfile = { mode: 'external' | 'builtin'; source: string; fingerprint: string; promptSkillId?: string }
const categories = ['人物资产', '场景资产', '道具资产'] as const

function str(value: unknown, path: string) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(path + ' 不能为空')
  return value
}
function dictionary(value: unknown, path: string) {
  return record(value ?? {}, path)
}
function records(value: unknown, path: string) {
  return items(value, path).map((item, index) => record(item, `${path}[${index}]`))
}
function rowsByName(value: unknown, path: string, analysisOnly = false) {
  const table = new Map<string, [string, string, string]>()
  for (const [index, item] of items(value, path).entries()) {
    const rowPath = `${path}[${index}]`
    const row = items(item, rowPath)
    if (row.length !== 3 || typeof row[1] !== 'string') throw new Error(rowPath + ' 需要名称、范围、提示词三列，范围应为文本')
    const key = str(row[0], rowPath + '[0] 标准名')
    if (table.has(key)) throw new Error(path + ' 标准名重复：' + key)
    table.set(key, [key, row[1], analysisOnly && row[2] === '' ? '' : str(row[2], rowPath + '[2] 提示词')])
  }
  return table
}
function unique(items: unknown[]) {
  return [...new Map(items.map(item => [JSON.stringify(item), item])).values()]
}
function indexOfProject(data: RawProject) {
  const explicit = records(data.scene_index ?? [], 'scene_index')
  if (explicit.length) return explicit
  const scenes = new Map<string, RawProject>()
  for (const row of records(data.rows ?? [], 'rows')) {
    const sc = str(row.sc, 'rows.sc')
    if (!scenes.has(sc)) scenes.set(sc, { sc, scname: str(row.scname, 'rows.scname').split(' · ')[0] })
  }
  return [...scenes.values()].sort((a, b) => String(a.sc).localeCompare(String(b.sc), 'zh-CN', { numeric: true }))
}
function mergeField(old: unknown, next: unknown, path: string, warnings: Set<string>): unknown {
  if (path.startsWith('asset_versions.道具资产.') && path.endsWith('.production') && old && typeof old === 'object' && next && typeof next === 'object') {
    const before = old as RawProject, after = next as RawProject
    if (before.status === 'review' && after.status === 'independent' && typeof after.reason === 'string' && after.reason.trim()) return next
  }
  if (old === undefined) return next
  if (next === undefined || JSON.stringify(old) === JSON.stringify(next)) return old
  if (path.startsWith('asset_versions.') && path.endsWith('.state_prompts') && Array.isArray(old) && Array.isArray(next)) {
    const saved = new Map(records(old, path).map(item => [item.label, item]))
    const added = records(next, path).filter(item => {
      const existing = saved.get(item.label)
      if (!existing) return true
      if (JSON.stringify(existing) !== JSON.stringify(item)) warnings.add(path + '「' + String(item.label) + '」已保留原提示词。')
      return false
    })
    return [...old, ...added]
  }
  if (Array.isArray(old) && Array.isArray(next) && (/^meta\.(?:todos|notes|selfcheck|links)$/u.test(path) || path.endsWith('.states'))) {
    return unique([...old, ...next])
  }
  if (old && next && typeof old === 'object' && typeof next === 'object' && !Array.isArray(old) && !Array.isArray(next)) {
    const a = old as RawProject
    const b = next as RawProject
    const fields = new Set([...Object.keys(a), ...Object.keys(b)])
    return Object.fromEntries([...fields].map(k => [k, mergeField(Object.prototype.hasOwnProperty.call(a,k) ? a[k] : undefined,
      Object.prototype.hasOwnProperty.call(b,k) ? b[k] : undefined, path + '.' + k, warnings)]))
  }
  warnings.add(path + ' 与已有工作稿不同，已保留原值。')
  return old
}
function appendScope(old: string, scope: string) {
  if (!scope || old === scope || old.split('；').includes(scope)) return old
  return old ? old + '；' + scope : scope
}

function registerMissingRelationQuotes(scenes: RawProject[], source: Record<string, RawProject[]>, relations: RawProject[], unitText: string) {
  if (scenes.length !== 1) return
  const sc = str(scenes[0].sc, 'scene_index.sc')
  const entries = source[sc]
  const quotes = entries.map(entry => str(entry.quote, 'quote').replace(/\s+/gu, ' ').trim())
  let block: string | undefined
  for (const item of relations) {
    if (item.sceneId !== sc || typeof item.quote !== 'string' || !item.quote.trim()) continue
    const quote = item.quote.trim()
    const excerpt = quote.replace(/\s+/gu, ' ')
    if (quotes.some(text => text.includes(excerpt))) continue
    block ??= singleSceneSource(unitText, sc, scenes[0].source_heading)
    if (!block) return
    const at = block.indexOf(quote)
    if (at < 0 || block.indexOf(quote, at + 1) >= 0) continue
    // The original checker requires a note for evidence that assigns no assets.
    entries.push({ quote, note: '人物关系原文依据' })
    quotes.push(excerpt)
  }
}

/** Only the new segment may contribute new scenes. Existing authored fields are preserved on conflict. */
export function mergeBreakdownUnit(base: RawProject | null, delta: RawProject, unitText: string, profile: PromptProfile, analysisOnly = false, generated = false) {
  const previous = base ?? {}
  const notices = new Set<string>()
  const scenes = records(delta.scene_index, '本段 scene_index')
  if (!scenes.length) throw new Error('本段缺少场次底账，空镜和黑场也需要登记。')
  const oldScenes = indexOfProject(previous)
  const seen = new Set(oldScenes.map(s => s.sc))
  const normalizedText = unitText.replace(/\s+/gu, ' ')
  const foldQuotes = (text: string) => text.replace(/[“”]/gu, '"').replace(/[‘’]/gu, "'")
  const foldedText = foldQuotes(normalizedText)
  // Chinese sentences copied across paragraphs can lose the space representing the line break.
  // Use the match only to recover the actual source span, including its original punctuation.
  const betweenSentences = /(?<=[。！？]) *(?=[\p{Script=Han}"「『])/u
  // Restore the actual source spelling so the original Python checker receives a verbatim quote.
  const sourceSpelling = (row: RawProject) => {
    if (typeof row.quote !== 'string') return row
    const quote = row.quote.replace(/\s+/gu, ' ').trim()
    if (normalizedText.includes(quote)) return row
    const folded = foldQuotes(quote)
    const index = foldedText.indexOf(folded)
    if (index >= 0) return { ...row, quote: normalizedText.slice(index, index + quote.length) }
    const [first, ...rest] = folded.split(betweenSentences)
    if (!rest.length) return row
    for (let start = foldedText.indexOf(first); start >= 0; start = foldedText.indexOf(first, start + 1)) {
      let end = start + first.length
      if (rest.every(sentence => {
        if (foldedText[end] === ' ') end++
        if (!foldedText.startsWith(sentence, end)) return false
        end += sentence.length
        return true
      })) return { ...row, quote: normalizedText.slice(start, end) }
    }
    return row
  }
  const source: Record<string, RawProject[]> = Object.fromEntries(Object.entries(record(delta.source_check, '本段 source_check'))
    .map(([sc, entries]) => [sc, records(entries, `source_check[${JSON.stringify(sc)}]`).map(sourceSpelling)]))
  for (const s of scenes) {
    const sc = str(s.sc, 'scene_index.sc')
    if (seen.has(sc)) throw new Error('场号「' + sc + '」与已登记场次重复，请按原文区分集场号或同号异场。')
    seen.add(sc)
    const evidencePath = `source_check[${JSON.stringify(sc)}]`
    const evidence = records(source[sc], evidencePath)
    if (!evidence.length) throw new Error('第 ' + sc + ' 场缺少原文摘句')
    for (const [entry, e] of evidence.entries()) {
      const quote = str(e.quote, `${evidencePath}[${entry}].quote`).replace(/\s+/gu, ' ').trim()
      if (!normalizedText.includes(quote)) throw new MissingSceneQuote(sc, entry, e.quote as string)
    }
  }
  const currentScenes = new Set<string>(scenes.map(s => str(s.sc, 'scene_index.sc')))
  if (Object.keys(source).some(sc => !currentScenes.has(sc))) throw new Error('本段 source_check 包含其他场次')
  const newRows = records(delta.rows, '本段 rows').map(row => {
    if (!currentScenes.has(str(row.sc, 'row.sc'))) throw new Error('本段人物记录引用了其他场次：' + String(row.sc))
    const clean = { ...row }
    // The source contract takes prompts from the catalog. Historical copies remain untouched.
    for (const field of ['prompt', 'scene_items', 'prop_items']) delete clean[field]
    return clean
  })
  const oldRoles = records(previous.roles ?? [], 'roles')
  const roles = new Map(oldRoles.map(r => [str(r.key, 'role.key'), r]))
  const localRoles = new Set<string>()
  for (const r of records(delta.roles, '本段 roles')) {
    const key = str(r.key, 'role.key')
    if (localRoles.has(key)) throw new Error('本段角色编号重复：' + key)
    localRoles.add(key)
    const old = roles.get(key)
    if (old && old.name !== r.name) throw new Error('角色编号 ' + key + ' 对应两个姓名：' + String(old.name) + '、' + String(r.name))
    roles.set(key, mergeField(old, r, '角色 ' + key, notices) as RawProject)
  }
  const oldMeta = dictionary(previous.meta, 'meta')
  const newMeta = { ...dictionary(delta.meta, '本段 meta') }
  const visual = updateVisualAnalysis(importedVisualProfile(oldMeta.visual_profile),
    extractVisualProfile(unitText, newMeta.visual_profile), 'segment')
  delete newMeta.visual_profile
  const relations = newMeta.character_relations === undefined ? undefined
    : records(newMeta.character_relations, 'meta.character_relations')
  if (relations?.length) registerMissingRelationQuotes(scenes, source, relations, unitText)
  const newRelations = readCharacterRelations(relations?.map(sourceSpelling), new Set(roles.keys()), currentScenes, source, unitText)
  delete newMeta.character_relations
  delete newMeta.asset_prompt_profiles
  delete newMeta.prompt_profile
  // Global title, style and source describe the original project; segment-specific values are not revisions.
  for (const k of ['title', 'source', 'style', 'date', 'episode_label']) if (oldMeta[k]) delete newMeta[k]
  const meta = { ...mergeField(oldMeta, newMeta, 'meta', notices) as RawProject }
  if (visual?.fields) meta.visual_profile = visual.fields
  else delete meta.visual_profile
  if (newRelations.length) meta.character_relations = [...items(oldMeta.character_relations ?? [], 'meta.character_relations'), ...newRelations]
  const oldProfile = oldMeta.prompt_profile ?? (base ? { mode: 'builtin', source: 'prompt-skill', fingerprint: '' } : profile)
  const perAsset = { ...dictionary(meta.asset_prompt_profiles, 'meta.asset_prompt_profiles') }
  const canon = dictionary(mergeField(previous.canon, delta.canon, 'canon', notices), 'canon')
  const assets: RawProject = {}
  const oldAssets = dictionary(previous.assets, 'assets')
  const added = record(delta.assets, '本段 assets')
  const touched = new Map<string, Set<string>>()
  const declared = new Map<string, Set<string>>()
  for (const category of categories) {
    const old = rowsByName(oldAssets[category] ?? [], '已有工作稿 assets.' + category, analysisOnly)
    touched.set(category, new Set(old.keys()))
    const profiles = { ...dictionary(perAsset[category], 'asset_prompt_profiles.' + category) }
    const updated = new Map(old)
    const newNames = rowsByName(added[category], 'assets.' + category, analysisOnly)
    const kind = category === '场景资产' ? 'scene' : category === '道具资产' ? 'prop' : ''
    const aliases = dictionary(canon[kind], 'canon.' + kind)
    const reported = new Set<string>()
    declared.set(category, reported)
    for (const [submittedName, row] of newNames) {
      const key = Object.prototype.hasOwnProperty.call(aliases, submittedName) ? str(aliases[submittedName], '别名目标') : submittedName
      if (key !== submittedName && !old.has(key)) {
        if (newNames.has(key)) continue
        throw new Error('别名「' + submittedName + '」指向未登记资产「' + key + '」')
      }
      reported.add(key)
      const already = old.get(key)
      if (already) {
        if (already[2] !== row[2] && (!analysisOnly || row[2])) notices.add(category + '「' + key + '」提示词与已有工作稿不同，已保留原提示词。')
        updated.set(key, [key, appendScope(updated.get(key)![1], row[1]), already[2]])
      } else {
        if (analysisOnly && generated && row[2]) {
          throw new Error('本次只拆资产清单，请将新增资产「' + key + '」的提示词留空后重交本段。')
        }
        updated.set(key, row)
        if (JSON.stringify(profile) !== JSON.stringify(oldProfile)) Object.defineProperty(profiles, key, { value: profile, enumerable: true, configurable: true, writable: true })
      }
    }
    if (Object.keys(profiles).length) perAsset[category] = profiles
    assets[category] = [...updated.values()]
  }
  const merged: RawProject = { ...delta, ...previous, meta: { ...meta, prompt_profile: oldProfile, asset_prompt_profiles: perAsset },
    assets, roles: [...roles.values()], rows: [...records(previous.rows ?? [], 'rows'), ...newRows], scene_index: [...oldScenes, ...scenes] }
  for (const key of ['looks','canon','asset_versions','look_edits','prop_edits']) {
    if (delta[key] !== undefined || previous[key] !== undefined) merged[key] = mergeField(previous[key], delta[key], key, notices)
  }
  const newChecks = Object.fromEntries(Object.entries(source).map(([sc, entries]) => [sc, entries.map((evidence, index) => {
    const normalized = { ...evidence }
    for (const [field, kind] of [['scenes','scene'], ['props','prop']] as const) {
      if (evidence[field] === undefined) continue
      const aliases = dictionary(canon[kind], 'canon.' + kind)
      const fieldPath = `source_check[${JSON.stringify(sc)}][${index}].${field}`
      normalized[field] = items(evidence[field], fieldPath).map((item, itemIndex) => {
        const name = str(item, `${fieldPath}[${itemIndex}]`)
        return Object.prototype.hasOwnProperty.call(aliases, name) ? aliases[name] : name
      })
    }
    return normalized
  })]))
  const checks = { ...dictionary(previous.dopi_partial_source_check, '历史部分摘句'), ...dictionary(previous.source_check, 'source_check'), ...newChecks }
  if (oldScenes.every(s => Object.prototype.hasOwnProperty.call(checks, String(s.sc)))) {
    merged.source_check = checks
    delete merged.dopi_partial_source_check
  } else {
    // The Python skill requires source_check to cover every scene if present. Retain partial evidence separately.
    delete merged.source_check
    merged.dopi_partial_source_check = checks
    notices.add('历史场次缺少原文摘句，新增场次的摘句已保存在 dopi_partial_source_check 中。')
  }
  const normalized = importDramaMasterTable(merged, undefined, analysisOnly)
  const categoryFor = { character: '人物资产', scene: '场景资产', prop: '道具资产' }
  const lookup = new Map(normalized.assets.map(a => [JSON.stringify([categoryFor[a.category], a.canonicalName]), a]))
  for (const cat of categories) {
    for (const row of assets[cat] as string[][]) {
      const card = lookup.get(JSON.stringify([cat, row[0]]))
      if (!card) continue
      if (generated && cat === '人物资产' && !touched.get(cat)?.has(row[0])) {
        const look = card
        const link = look.dependencies[0]
        const source = link?.editKind === 'wardrobe' && lookup.get(JSON.stringify([cat, link.sourceName]))
        if (source && source.ageStage && look.ageStage && source.ageStage !== look.ageStage)
          throw new Error('「' + row[0] + '」的换装底图属于其他年龄阶段，请引用同一阶段的底图。')
      }
      if (!touched.get(cat)?.has(row[0])) continue
      const uses = card.usages.filter(u => currentScenes.has(u.sceneId))
      const sceneIds = [...new Set(uses.map(u => u.sceneId))]
      if (sceneIds.length && !declared.get(cat)?.has(row[0])) row[1] = appendScope(row[1], '场次 ' + sceneIds.join('、'))
    }
  }
  const messages = [...notices]
  if (messages.length) (merged.meta as RawProject).todos = unique([...items(meta.todos ?? [], 'meta.todos'), ...messages])
  return { raw: generated ? applyGeneratedLooks(merged, normalized, base, isVisualWriter(profile), analysisOnly) : merged, conflicts: messages }
}

export function priorDirectory(raw: RawProject | null) {
  if (!raw) return {}
  const assets = dictionary(raw.assets, 'assets')
  const roles = records(raw.roles ?? [], 'roles').map(r => [r.key, r.name, r.type, r.reference_image ?? ''])
  const owner = new Map(records(raw.rows ?? [], 'rows').map(r => [r.asset, r.role_key]))
  const versions = dictionary(raw.asset_versions, 'asset_versions')
  // Keep the compact positional rows stable for saved tasks. A separate sparse map
  // carries continuity across units without sending prompts or image data.
  const versionContext: Record<string, Record<string, RawProject>> = {}
  for (const category of categories) {
    const entries = Object.entries(dictionary(versions[category], category)).flatMap(([name, value]) => {
      const spec = dictionary(value, name)
      const info = Object.fromEntries(['age_stage', 'source_asset', 'states'].flatMap(key =>
        spec[key] && (!Array.isArray(spec[key]) || spec[key].length) ? [[key, spec[key]]] : []))
      return Object.keys(info).length ? [[name, info]] : []
    })
    if (entries.length) versionContext[category] = Object.fromEntries(entries)
  }
  const meta = dictionary(raw.meta, 'meta')
  const visual = importedVisualProfile(meta.visual_profile)
  return { versionContext: Object.keys(versionContext).length ? versionContext : undefined,
    project: raw.meta && { title: meta.title, style: meta.style, ...(visual && { visual_profile: visual.fields }) },
    roles, sceneIds: indexOfProject(raw).map(s => s.sc), canon: raw.canon, assets: Object.fromEntries(categories.map(c => {
      const specs = dictionary(versions[c], c)
      return [c, [...rowsByName(assets[c] ?? [], 'assets.' + c, true).keys()].map(n => {
        const spec = dictionary(Object.prototype.hasOwnProperty.call(specs,n) ? specs[n] : undefined, n)
        return [n, spec.role_key ?? (c === '人物资产' ? owner.get(n) : '') ?? '', spec.family ?? '', spec.variant ?? '', ...(c === '人物资产' ? [dictionary(Object.prototype.hasOwnProperty.call(raw.look_edits ?? {}, n) ? dictionary(raw.look_edits, 'look_edits')[n] : undefined, n).source_asset ?? '基础形象'] : [])]
      })]
    })) }
}
