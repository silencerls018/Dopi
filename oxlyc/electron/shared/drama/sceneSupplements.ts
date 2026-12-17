import { ensureCharacterBases } from './characterBases'
import type { DramaAsset, DramaAssetCategory, DramaLibrary, DramaScene } from './model'

export type MissingAsset = { category: DramaAssetCategory; name: string; quote?: string; reason?: string }
/** A null scene records a library card created independently of the script. */
export type SceneSupplement = MissingAsset & { sceneId: string | null; assetId: string }
const normalize = (s: string) => s.trim().normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase()

export function validMissingAsset(item: unknown): item is MissingAsset {
  if (!item || typeof item !== 'object') return false
  const row = item as MissingAsset
  return ['character', 'scene', 'prop'].includes(row.category) && typeof row.name === 'string' && !!row.name.trim()
    && (row.quote === undefined || typeof row.quote === 'string') && (row.reason === undefined || typeof row.reason === 'string')
}

export function sceneAssetMatches(library: DramaLibrary, item: MissingAsset) {
  const name = normalize(item.name)
  const active = library.assets.filter(a => !a.archived && a.category === item.category)
  const canonical = active.filter(a => normalize(a.canonicalName) === name)
  return canonical.length ? canonical : active.filter(a =>
    [a.name, ...(a.referenceAliases ?? [])].some(alias => normalize(alias) === name))
}

export function matchingSceneAsset(library: DramaLibrary, item: MissingAsset) {
  const matches = sceneAssetMatches(library, item)
  if (matches.length > 1) throw new Error('名称对应多项资产，请使用可区分的标准名称：' + item.name)
  return matches[0]
}

export function manualAssetConflict(library: DramaLibrary, item: MissingAsset) {
  const conflict = sceneAssetMatches(library, item)[0]
  if (conflict) return '已有同名资产「' + conflict.name + '」。请更换名称，或在原资产中添加候选图。'
  const parts = splitName(item.name.trim())
  if (!parts || item.category === 'prop') return ''
  const same = library.assets.find(a => !a.archived && a.category === item.category &&
    normalize(a.subject) === normalize(parts[1]) && normalize(a.variant) === normalize(parts[2]))
  return same ? '已存在相同的' + (item.category === 'character' ? '角色造型' : '场景版本') + '「' + same.name + '」。' : ''
}

function splitName(name: string) {
  return /^(.+?)[（(]([^（）()]+)[）)]$/u.exec(name)
}

function makeAsset(row: SceneSupplement, library: DramaLibrary): DramaAsset {
  const { name, category, assetId } = row
  const parts = splitName(name)
  const subject = parts?.[1].trim() || name
  const cast = category === 'character' ? library.cast?.filter(r => normalize(r.name) === normalize(subject)) : undefined
  if (cast && cast.length > 1) throw new Error('角色同名，请先选用能区分身份的现有造型名称。')
  const role = cast?.[0]
  const subjectId = role ? 'role:' + role.key : category === 'character' ? 'role:supplement:' + encodeURIComponent(subject) : category + ':' + subject
  return { id: assetId, category, canonicalName: name, name, sourceName: name, prompt: '', sourcePrompt: '',
    ...(category === 'prop' && row.reason && { propProduction: { status: 'independent' as const, decision: 'independent' as const, reason: row.reason } }),
    subject, subjectId, variant: parts?.[2].trim() ?? '',
    isLead: role?.type === '主角', usages: [], scope: '', states: [], dependencies: [], archived: false }
}

function attach(asset: DramaAsset, scene: DramaScene, quote?: string): DramaAsset {
  if (asset.usages.some(u => u.sceneId === scene.id)) return asset
  const roleKey = asset.category === 'character' ? asset.usages.find(u => u.roleKey)?.roleKey ||
    (asset.subjectId.startsWith('role:') ? asset.subjectId.slice(5) : 'supplement:' + asset.subject) : ''
  const usages = [...asset.usages, { sceneId: scene.id, sceneName: scene.name, fragment: '', roleKey,
    roleName: roleKey ? asset.subject : '', fit: '', state: '', ...(quote && { quote }) }]
  return { ...asset, usages, scope: [...new Set(usages.map(u => u.sceneId))].join('、') }
}

function newAssetId(library: DramaLibrary, category: DramaAssetCategory, name: string) {
  const base = 'drama-' + category + '-' + encodeURIComponent(name)
  let id = base
  for (let i = 2; library.assets.some(a => a.id === id); i++) id = base + '-' + i
  return id
}

export function addManualAsset(library: DramaLibrary, item: MissingAsset, sceneIds: readonly string[], prompt: string) {
  if (!validMissingAsset(item)) throw new Error('请选择资产类型并填写名称。')
  const name = item.name.trim()
  const conflict = manualAssetConflict(library, item)
  if (conflict) throw new Error(conflict)
  const selected = new Set(sceneIds)
  const scenes = library.scenes.filter(scene => selected.has(scene.id))
  if (scenes.length !== selected.size) throw new Error('所选场次已变化，请重新选择。')
  const assetId = newAssetId(library, item.category, name)
  const row: SceneSupplement = { sceneId: null, assetId, name, category: item.category }
  let asset = makeAsset(row, library)
  for (const scene of scenes) asset = attach(asset, scene)
  const supplements = [...(library.supplements ?? []), row, ...scenes.map(scene => ({ ...row, sceneId: scene.id }))]
  const next = ensureCharacterBases({ ...library, supplements, assets: [...library.assets, asset] }, library)
  // Apply authored text after deriving dependencies, just like an edit in the inspector.
  const text = prompt.trim()
  if (!text) return { library: next, assetId }
  const assets = next.assets.map(a => a.id === assetId
    ? { ...a, prompt: text, dependencies: a.dependencies.map(dep => ({ ...dep, editPrompt: text })) } : a)
  return { library: { ...next, assets }, assetId }
}

export function addSceneSupplements(library: DramaLibrary, sceneId: string, items: readonly MissingAsset[]): DramaLibrary {
  const scene = library.scenes.find(s => s.id === sceneId)
  if (!scene) throw new Error('所选场次已变化，请重新选择。')
  let result = library
  for (const item of items) {
    if (!validMissingAsset(item)) throw new Error('请选择资产类型并填写名称。')
    const existing = matchingSceneAsset(result, item)
    if (existing?.usages.some(u => u.sceneId === sceneId)) continue
    const name = existing?.canonicalName ?? item.name.trim()
    const assetId = existing?.id ?? newAssetId(result, item.category, name)
    const row: SceneSupplement = { sceneId, assetId, name, category: item.category, ...(item.reason && { reason: item.reason }), ...(item.quote && { quote: item.quote.trim() }) }
    const added = attach(existing ?? makeAsset(row, result), scene, row.quote)
    result = { ...result, supplements: [...(result.supplements ?? []), row],
      assets: existing ? result.assets.map(a => a === existing ? added : a) : [...result.assets, added] }
  }
  return result === library ? result : ensureCharacterBases(result, library)
}

/** Replay confirmed additions before applying saved identity decisions to a fresh import. */
export function restoreSceneSupplements(library: DramaLibrary, previous: SceneSupplement[] = [], stored: unknown = []): DramaLibrary {
  if (!Array.isArray(stored)) throw new Error('工作稿补录记录无效')
  const rows = new Map<string, SceneSupplement>()
  for (const value of [...previous, ...stored]) {
    const row = value as SceneSupplement
    if (!validMissingAsset(row) || (row.sceneId !== null && typeof row.sceneId !== 'string') || typeof row.assetId !== 'string' || !row.assetId || row.assetId in Object.prototype) throw new Error('工作稿补录记录无效')
    if (row.sceneId === null || library.scenes.some(s => s.id === row.sceneId)) rows.set(JSON.stringify([row.sceneId, row.assetId]), row)
  }
  if (!rows.size) return library
  const assets = [...library.assets]
  const confirmed: SceneSupplement[] = []
  for (const row of rows.values()) {
    const scene = library.scenes.find(s => s.id === row.sceneId)
    const byId = assets.find(a => a.id === row.assetId)
    if (byId && (byId.category !== row.category ||
      ![byId.canonicalName, ...(byId.referenceAliases ?? [])].includes(row.name))) {
      throw new Error('补录资产编号发生冲突，请检查工作稿。')
    }
    const existing = byId ?? assets.find(a => !a.archived && a.category === row.category && a.canonicalName === row.name)
    const base = existing?.archived ? { ...existing, archived: false, usages: [], scope: '' } : existing ?? makeAsset(row, library)
    const asset = scene ? attach(base, scene, row.quote) : base
    confirmed.push({ ...row, assetId: asset.id, name: asset.canonicalName })
    if (existing) assets[assets.indexOf(existing)] = asset
    else assets.push(asset)
  }
  return { ...library, supplements: confirmed, assets }
}
