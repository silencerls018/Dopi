import { ensureCharacterBases } from './characterBases'
import { manualLookDefaultPrompt } from './manualLookPrompt'
import { matchStoredManualScene, resolveManualScene, type ManualScene } from './manualSceneInput'
import type { DramaAsset, DramaAssetCategory, DramaLibrary, DramaScene } from './model'

export type MissingAsset = { category: DramaAssetCategory; name: string; quote?: string; reason?: string }
export type ManualAsset = MissingAsset & { lookOfId?: string; lookKind?: 'outfit' | 'state'; variant?: string }
export type SceneSupplement = ManualAsset & {
  /** A null scene records a library card created independently of the script. */
  sceneId: string | null
  assetId: string
  /** Keep the authored slate separate from the ID assigned by this import. Script numbers can change. */
  manualScene?: ManualScene
}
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

export function manualAssetConflict(library: DramaLibrary, item: ManualAsset) {
  const original = item.lookOfId && library.assets.find(asset =>
    asset.id === item.lookOfId && asset.category === item.category && !asset.archived && !asset.userDeleted)
  if (item.lookOfId && !original) return '原资产已移除或发生变化，请重新打开资产详情。'
  if ((original || item.lookKind) && !item.variant?.trim()) return '请填写造型或状态名称。'
  if (item.lookKind === 'outfit' && item.category !== 'character') return '只有人物可以添加服装造型。'
  const conflict = sceneAssetMatches(library, item)[0]
  if (conflict) return '已有同名资产「' + conflict.name + '」。请更换名称，或在原资产中添加候选图。'
  const parts = splitName(item.name.trim(), item.variant)
  if (!parts || item.category === 'prop' && !original) return ''
  const same = library.assets.find(a => !a.archived && a.category === item.category &&
    (original ? a.id === original.id || !!original.subjectId && a.subjectId === original.subjectId
      : normalize(a.subject) === normalize(parts[1])) && normalize(a.variant) === normalize(parts[2]))
  const label = item.category === 'character' ? '角色造型' : item.category === 'scene' ? '场景版本' : '道具状态'
  return same ? '已存在相同的' + label + '「' + same.name + '」。' : ''
}

function splitName(name: string, variant?: string) {
  if (variant && name.endsWith('（' + variant + '）')) return [name, name.slice(0, -variant.length - 2), variant]
  return /^(.+?)[（(]([^（）()]+)[）)]$/u.exec(name)
}

// Legacy scene/prop cards can lack a family. Give only the selected card a stable, private family.
function withLookSource(assets: DramaAsset[], row: SceneSupplement) {
  if (!row.lookOfId || row.category === 'character') return assets
  const source = assets.find(a => a.id === row.lookOfId && a.category === row.category && !a.archived && !a.userDeleted)
  if (!source || source.subjectId && source.subject) return assets
  const updated = { ...source, subject: source.subject || source.name,
    subjectId: source.subjectId || source.category + ':look:' + source.id }
  return assets.map(a => a === source ? updated : a)
}

function makeAsset(row: SceneSupplement, library: DramaLibrary): DramaAsset {
  const { name, category, assetId } = row
  const parts = splitName(name, row.variant)
  const subject = parts?.[1].trim() || name
  if (row.lookOfId) {
    // A partial draft can omit the original. Never infer another cast member from the display name.
    const original = library.assets.find(a => a.id === row.lookOfId && a.category === category)
    return { id: assetId, category, canonicalName: name, name, sourceName: name, prompt: '', sourcePrompt: '',
      subject: original?.subject || subject, subjectId: original?.subjectId ?? category + ':look:' + row.lookOfId,
      variant: row.variant || parts?.[2] || '', isLead: original?.isLead ?? false,
      usages: [], scope: '', states: [], dependencies: [], archived: false }
  }
  const cast = category === 'character' ? library.cast?.filter(r => normalize(r.name) === normalize(subject)) : undefined
  if (cast && cast.length > 1) throw new Error('角色同名，请先选用能区分身份的现有造型名称。')
  const role = cast?.[0]
  const subjectId = role ? 'role:' + role.key : category === 'character' ? 'role:supplement:' + encodeURIComponent(subject) : category + ':' + subject
  return { id: assetId, category, canonicalName: name, name, sourceName: name, prompt: '', sourcePrompt: '',
    ...(category === 'prop' && row.reason && { propProduction: { status: 'independent' as const, decision: 'independent' as const, reason: row.reason } }),
    subject, subjectId, variant: parts?.[2].trim() ?? '',
    isLead: role?.type === '主角', usages: [], scope: '', states: [], dependencies: [], archived: false }
}

function attach(asset: DramaAsset, scene: DramaScene, row: SceneSupplement): DramaAsset {
  if (asset.usages.some(u => u.sceneId === scene.id)) return asset
  const roleKey = asset.category === 'character' ? asset.usages.find(u => u.roleKey)?.roleKey ||
    (asset.subjectId.startsWith('role:') ? asset.subjectId.slice(5) : row.lookOfId ? '' : 'supplement:' + asset.subject) : ''
  const usages = [...asset.usages, { sceneId: scene.id, sceneName: scene.name, fragment: '', roleKey,
    roleName: roleKey ? asset.subject : '', fit: row.lookKind === 'outfit' ? asset.variant : '',
    state: row.lookKind === 'state' ? asset.variant : '', ...(row.quote && { quote: row.quote }) }]
  return { ...asset, usages, scope: [...new Set(usages.map(u => u.sceneId))].join('、') }
}

/** Keep manual versions linked to their source without creating a dependency cycle on reimport. */
function applyLook(asset: DramaAsset, row: SceneSupplement, assets: DramaAsset[]): DramaAsset {
  const variant = row.variant?.trim() || asset.variant
  if (!variant || !row.lookKind) return asset
  const scenes = [...new Set(asset.usages.map(use => use.sceneId))]
  const states = row.lookKind === 'state'
    ? [...asset.states.filter(state => state.label !== variant), { label: variant, scenes }] : asset.states
  const next = { ...asset, states, variant }
  if (!row.lookOfId) return next
  const source = assets.find(a => a.id === row.lookOfId && a.category === asset.category)
  // User deletions are handled together by ensureCharacterBases, including reassignment to another look.
  if (source?.userDeleted) return next
  const defaultPrompt = manualLookDefaultPrompt(asset.category, variant, row.lookKind)
  const withoutReference = (look: DramaAsset) => {
    const dependencies = look.dependencies.filter(dep => dep.sourceId !== row.lookOfId)
    if (dependencies.length === look.dependencies.length) return look
    const clear = !dependencies.length && !look.writingProfile && look.prompt === look.sourcePrompt && look.prompt === defaultPrompt
    return { ...look, dependencies, ...(clear && { prompt: '', sourcePrompt: '' }) }
  }
  // The original may temporarily disappear during a partial script reanalysis.
  if (!source || source.archived) return withoutReference(next)
  const roles = new Set(source.usages.map(use => use.roleKey).filter(Boolean))
  const roleKey = source.subjectId.startsWith('role:') ? source.subjectId.slice(5) : roles.size === 1 ? [...roles][0] : ''
  const linked = { ...next, subject: source.subject || asset.subject, subjectId: source.subjectId, isLead: source.isLead,
    ...(source.category === 'character' && source.ageStage && { ageStage: source.ageStage }),
    ...(source.category === 'character' && source.identityFeatures && { identityFeatures: source.identityFeatures }),
    usages: asset.category === 'character' && (source.subjectId !== asset.subjectId || (roleKey && !asset.usages.some(use => use.roleKey)))
      ? asset.usages.map(use => ({ ...use, roleKey, roleName: roleKey ? source.subject : '' })) : asset.usages }
  if (asset.dependencies.length && !asset.dependencies.some(dep => dep.sourceId === source.id)) return linked
  const visited = new Set<string>()
  const pending = [source]
  while (pending.length) {
    const parent = pending.pop()!
    if (parent.id === asset.id) return withoutReference(linked)
    if (visited.has(parent.id)) continue
    visited.add(parent.id)
    for (const dep of parent.dependencies) {
      const base = assets.find(a => a.id === dep.sourceId && !a.archived)
      if (base) pending.push(base)
    }
  }
  if (asset.dependencies.length) return linked
  const outfit = row.lookKind === 'outfit' && asset.category === 'character'
  const editPrompt = asset.prompt.trim() || defaultPrompt
  return { ...linked, prompt: editPrompt, sourcePrompt: asset.prompt.trim() ? asset.sourcePrompt : editPrompt,
    dependencies: [{ sourceId: source.id, sourceName: source.canonicalName, editPrompt, ...(outfit && { editKind: 'wardrobe' as const }) }] }
}

function newAssetId(library: DramaLibrary, category: DramaAssetCategory, name: string) {
  const base = 'drama-' + category + '-' + encodeURIComponent(name)
  let id = base
  for (let i = 2; library.assets.some(a => a.id === id); i++) id = base + '-' + i
  return id
}

function sceneFields(scene: DramaScene) {
  return { sceneId: scene.id, ...(scene.manual && { manualScene: { id: scene.id, name: scene.name } }) }
}

/** Only explicitly typed entries may create a scene. A stale choice must fail instead of being recreated. */
function withManualScenes(library: DramaLibrary, selected: Set<string>, manual: readonly ManualScene[]) {
  if (!selected.size) throw Error('请至少选择或填写一个所属场次。')
  if (!manual.length) return library
  const scenes = [...library.scenes]
  const added = new Map<string, string>()
  for (const entry of manual) {
    if (!entry || !selected.has(entry.id)) throw Error('手填场次已变化，请重新确认。')
    if (added.has(entry.id) && added.get(entry.id) === entry.name) continue
    const { scene, existing } = resolveManualScene(entry.id === entry.name ? entry.id : entry.id + ' · ' + entry.name, scenes)
    if (existing || scene.id !== entry.id || scene.name !== entry.name) throw Error('场次已存在或内容有变化，请核对后重新选择。')
    scenes.push({ ...scene, fragments: [], manual: true })
    added.set(scene.id, scene.name)
  }
  return { ...library, scenes }
}

export function addManualAsset(library: DramaLibrary, item: ManualAsset, sceneIds: readonly string[], prompt: string,
  manualScenes?: readonly ManualScene[]) {
  if (!validMissingAsset(item)) throw new Error('请选择资产类型并填写名称。')
  const name = item.name.trim()
  const conflict = manualAssetConflict(library, item)
  if (conflict) throw new Error(conflict)
  const selected = new Set(sceneIds)
  // Legacy callers can still restore a reference-only card saved without scene assignments.
  if (manualScenes !== undefined) library = withManualScenes(library, selected, manualScenes)
  const scenes = library.scenes.filter(scene => selected.has(scene.id))
  if (scenes.length !== selected.size) throw new Error('所选场次已变化，请重新选择。')
  const assetId = newAssetId(library, item.category, name)
  const row: SceneSupplement = { sceneId: null, assetId, name, category: item.category,
    ...(item.lookOfId && { lookOfId: item.lookOfId }), ...((item.lookKind || item.lookOfId) && { lookKind: item.lookKind ?? 'state' }),
    ...(item.variant?.trim() && { variant: item.variant.trim() }) }
  const sourceAssets = withLookSource(library.assets, row)
  let asset = makeAsset(row, { ...library, assets: sourceAssets })
  for (const scene of scenes) asset = attach(asset, scene, row)
  const supplements = [...(library.supplements ?? []), row, ...scenes.map(scene => ({ ...row, ...sceneFields(scene) }))]
  if (row.lookOfId || row.lookKind) {
    const look = applyLook({ ...asset, prompt: prompt.trim() }, row, sourceAssets)
    return { library: { ...library, supplements, assets: [...sourceAssets, look] }, assetId }
  }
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
    const row: SceneSupplement = { ...sceneFields(scene), assetId, name, category: item.category, ...(item.reason && { reason: item.reason }), ...(item.quote && { quote: item.quote.trim() }) }
    const added = attach(existing ?? makeAsset(row, result), scene, row)
    result = { ...result, supplements: [...(result.supplements ?? []), row],
      assets: existing ? result.assets.map(a => a === existing ? added : a) : [...result.assets, added] }
  }
  return result === library ? result : ensureCharacterBases(result, library)
}

/** Replay confirmed additions before applying saved identity decisions to a fresh import. */
export function restoreSceneSupplements(library: DramaLibrary, previous: SceneSupplement[] = [], stored: unknown = []): DramaLibrary {
  if (!Array.isArray(stored)) throw new Error('工作稿补录记录无效')
  const rows = new Map<string, SceneSupplement>()
  const scenes = [...library.scenes]
  const byScene = new Map(scenes.map(scene => [scene.id, scene]))
  const deleted = new Set(library.assets.filter(asset => asset.userDeleted).map(asset => asset.id))
  for (const value of [...previous, ...stored]) {
    let row = value as SceneSupplement
    if (!validMissingAsset(row) || (row.sceneId !== null && typeof row.sceneId !== 'string') || typeof row.assetId !== 'string' || !row.assetId || row.assetId in Object.prototype) throw new Error('工作稿补录记录无效')
    if ((row.lookOfId !== undefined && (typeof row.lookOfId !== 'string' || !row.lookOfId || row.lookOfId === row.assetId || row.lookOfId in Object.prototype)) ||
      (row.variant !== undefined && typeof row.variant !== 'string') ||
      (row.lookKind !== undefined && row.lookKind !== 'state' && !(row.lookKind === 'outfit' && row.category === 'character'))) throw new Error('工作稿中的造型或状态无效')
    if (deleted.has(row.assetId)) continue
    if (row.manualScene !== undefined) {
      if (!row.sceneId || row.sceneId in Object.prototype || !row.manualScene) throw Error('工作稿中的手填场次无效。')
      const entered = { id: row.manualScene.id, name: row.manualScene.name }
      const match = matchStoredManualScene(entered, scenes)
      row = { ...row, sceneId: match?.id ?? entered.id, manualScene: entered }
      if (!match) {
        const scene = { ...entered, manual: true as const, fragments: [] }
        scenes.push(scene)
        byScene.set(scene.id, scene)
      }
    }
    if (row.sceneId === null || byScene.has(row.sceneId)) rows.set(JSON.stringify([row.sceneId, row.assetId]), row)
  }
  if (!rows.size) return library
  let assets = [...library.assets]
  const confirmed: SceneSupplement[] = []
  for (const row of rows.values()) {
    const scene = row.sceneId === null ? undefined : byScene.get(row.sceneId)
    const byId = assets.find(a => a.id === row.assetId)
    if (byId?.userDeleted) continue
    if (byId && (byId.category !== row.category ||
      ![byId.canonicalName, ...(byId.referenceAliases ?? [])].includes(row.name))) {
      throw new Error('补录资产编号发生冲突，请检查工作稿。')
    }
    const existing = byId ?? assets.find(a => !a.archived && a.category === row.category && a.canonicalName === row.name)
    const base = existing?.archived ? { ...existing, archived: false, usages: [], scope: '' } : existing ?? makeAsset(row, { ...library, assets })
    const asset = scene ? attach(base, scene, row) : base
    confirmed.push({ ...row, assetId: asset.id, name: asset.canonicalName })
    if (existing) assets[assets.indexOf(existing)] = asset
    else assets.push(asset)
  }
  for (const row of confirmed) {
    if (row.sceneId !== null || !row.lookKind) continue
    assets = withLookSource(assets, row)
    const index = assets.findIndex(asset => asset.id === row.assetId)
    if (index >= 0) assets[index] = applyLook(assets[index], row, assets)
  }
  return { ...library, scenes, supplements: confirmed, assets }
}
