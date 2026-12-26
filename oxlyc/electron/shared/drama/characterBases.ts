import type { RawProject } from './originalBreakdownMerge'
import type { DramaAsset, DramaLibrary } from './model'
import { manualLookDefaultPrompt } from './manualLookPrompt'
import { isUserPromptTemplate } from './importedPromptProfile'
import { isWardrobeEdit, referenceChange, wardrobeEditPrompt } from './wardrobeEdit'
import { portraitPromptParts, type DramaPromptLanguage } from './promptLanguage'

// Normalize layouts only for the built-in portrait writer. Authored skills own the entire draft.
export function basicPortraitPrompt(text: string, language?: DramaPromptLanguage) {
  const { form, body } = portraitPromptParts(text, language)
  const layout = /(?:三视图|多视图|多角度视图|三面图|转面图|九宫格|四宫格|拼图|turnaround|three[- ]view|multi[- ]view|contact sheet|[234]×[234]|FACE (?:FRONT|SIDE)|BODY FRONT|正侧背)/iu
  if (!layout.test(body)) return form + body
  const details = body.replace(/【(?:左侧|右侧|中间)】/gu, '。')
    .split(/[。；;，,\n]+/u).map(s => s.trim()).filter(s => s && !layout.test(s) && !/^(?:正面脸部特[写像]|侧面全身像|从左到右排列)/u.test(s))
  return form + details.join('。')
}

function object(value: unknown): RawProject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RawProject : {}
}

/** Synchronize generated rows and their legacy prompt copies. Authored imports bypass this step. */
export function applyGeneratedLooks(raw: RawProject, library: DramaLibrary, prior: RawProject | null, builtin: boolean, analysisOnly = false) {
  const pools = object(raw.assets)
  const rows = pools.人物资产
  if (!Array.isArray(rows) || !rows.length) return raw
  const earlier = object(prior?.assets).人物资产
  const existing = new Set(Array.isArray(earlier) ? earlier.filter(Array.isArray).map(row => row[0]) : [])
  const byName = new Map(library.assets.filter(a => a.category === 'character' && !a.archived).map(a => [a.canonicalName, a]))
  const versions = object(object(raw.asset_versions).人物资产)
  const edits = new Map(Object.entries(object(raw.look_edits)))
  const updated = new Map<string, string>()
  const people = rows.map(row => {
    if (!Array.isArray(row) || existing.has(row[0])) return row
    const name = row[0]
    const asset = byName.get(name)
    if (!asset) return row
    const dep = asset.dependencies[0]
    const description = object(Object.prototype.hasOwnProperty.call(versions, name) ? versions[name] : undefined).identity_description
    const keepBody = isUserPromptTemplate(asset.writingProfile ?? asset.importedWritingProfile) && asset.prompt.trim()
    const prompt = analysisOnly ? '' : dep && !keepBody && (builtin || isWardrobeEdit(asset)) ? dep.editPrompt : builtin && !keepBody
      ? basicPortraitPrompt(asset.prompt.trim() || (typeof description === 'string' ? description : '')) : asset.prompt
    if (dep) edits.set(name, { ...object(edits.get(name)), source_asset: dep.sourceName,
      ...(dep.editKind && { edit_kind: dep.editKind }), ...(!analysisOnly && dep.editPrompt && { changes: dep.editPrompt, edit_prompt: dep.editPrompt }) })
    updated.set(name, prompt)
    return [name, row[1], prompt]
  })
  return { ...raw, assets: { ...pools, 人物资产: people }, ...(edits.size && { look_edits: Object.fromEntries(edits) }),
    rows: Array.isArray(raw.rows) ? raw.rows.map(row => updated.has(row.asset) && typeof row.prompt === 'string'
      ? { ...row, prompt: updated.get(row.asset) } : row) : raw.rows }
}

function lookChange(asset: DramaAsset) {
  const values = new Set<string>()
  for (const use of asset.usages) {
    if (use.fit && use.fit !== asset.canonicalName && use.fit !== '无') values.add(use.fit)
    const state = use.state.replace(/^有\s*[｜|]\s*/u, '').trim()
    if (state && !/^(无|无变化|同上|同前)$/.test(state)) values.add(state)
  }
  if (!values.size && asset.variant) values.add(asset.variant)
  return values.size ? '将图1中的人物调整为以下造型：' + [...values].join('；') : ''
}

type LookLink = DramaAsset['dependencies'][number]

/** Re-importing an original script can re-introduce references to deliberately removed cards. */
function releaseDeletedSources(library: DramaLibrary, detached: Map<string, LookLink>): DramaLibrary {
  const removed = new Set(library.assets.filter(asset => asset.userDeleted).map(asset => asset.id))
  if (!removed.size) return library
  const manual = new Map(library.supplements?.filter(row => row.sceneId === null && row.lookKind).map(row => [row.assetId, row]))
  const assets = library.assets.map(asset => {
    if (asset.userDeleted) return asset.archived ? asset : { ...asset, archived: true }
    if (asset.archived) return asset
    const dependencies = asset.dependencies.filter(dep => !dep.sourceId || !removed.has(dep.sourceId))
    const prop = asset.propProduction
    const releaseHost = prop?.hostId && removed.has(prop.hostId)
    if (!releaseHost && dependencies.length === asset.dependencies.length) return asset
    const row = manual.get(asset.id)
    if (!dependencies.length && asset.dependencies.length === 1) detached.set(asset.id, asset.dependencies[0])
    // A generated "edit image 1" instruction cannot stand alone after removing its source.
    const clearDefault = detached.has(asset.id) && !asset.writingProfile && row?.lookKind && asset.prompt === asset.sourcePrompt &&
      asset.prompt === manualLookDefaultPrompt(asset.category, asset.variant, row.lookKind)
    return { ...asset, dependencies, ...(clearDefault && { prompt: '', sourcePrompt: '' }), ...(releaseHost && {
      propProduction: { status: 'review' as const, reason: prop.reason },
    }) }
  })
  return assets.some((asset, i) => asset !== library.assets[i]) ? { ...library, assets } : library
}

/** Link only looks with an unambiguous role identity. Explicit links may already describe a sequence of edits. */
export function ensureCharacterBases(library: DramaLibrary, previous?: DramaLibrary | null, analysisOnly = false): DramaLibrary {
  const detached = new Map<string, LookLink>()
  library = releaseDeletedSources(library, detached)
  const groups = new Map<string, DramaAsset[]>()
  for (const asset of library.assets) {
    if (asset.archived || asset.identityReview || asset.category !== 'character' || !asset.subjectId.startsWith('role:')) continue
    // A costume can reuse a face within its age stage. A child and an adult need separate bases.
    const stageKey = JSON.stringify([asset.subjectId, asset.ageStage?.trim() || ''])
    const looks = groups.get(stageKey) ?? []
    looks.push(asset)
    groups.set(stageKey, looks)
  }
  const changes = new Map<string, DramaAsset>()
  const priorBases = new Set(previous?.assets.filter(a => !a.archived && !a.dependencies.length).map(a => a.id))
  for (const looks of groups.values()) {
    const roots = looks.filter(a => !a.dependencies.length)
    const referenced = new Set(looks.flatMap(a => a.dependencies.map(d => d.sourceId)))
    const base = roots.find(a => priorBases.has(a.id)) ?? roots.find(a => referenced.has(a.id)) ?? roots[0]
    for (const look of looks) {
      let asset = look
      if (base && base !== look && !look.dependencies.length) {
        const prior = detached.get(look.id)
        const editPrompt = prior?.editPrompt ?? (analysisOnly && !look.prompt.trim() ? '' : lookChange(look))
        asset = { ...look, dependencies: [{ ...prior, sourceId: base.id, sourceName: base.canonicalName, editPrompt }] }
      }
      // An existing link can contain breakdown changes while the authored prompt is
      // still blank. Reloading or saving a draft must not promote changes to card copy.
      const unwrittenLink = look.dependencies.length && !look.prompt.trim() && !look.sourcePrompt.trim()
      // A writer can deliver both a self-contained portrait and a reference-image edit.
      // Keep both through import, reload and analysis of a later episode.
      const profile = asset.writingProfile ?? asset.importedWritingProfile
      const authored = profile?.mode === 'external' && !!asset.prompt.trim() && (isUserPromptTemplate(profile) || !isWardrobeEdit(asset))
      if (!unwrittenLink && !authored && asset.dependencies.length === 1 && asset.prompt === asset.sourcePrompt && (!analysisOnly || !!asset.prompt)) {
        const dep = asset.dependencies[0]
        const edit = (wardrobeEditPrompt(asset) ?? referenceChange(dep.editPrompt)) || (dep.editPrompt ? lookChange(asset) : '')
        if ((!analysisOnly || edit) && (edit !== asset.prompt || edit !== dep.editPrompt)) {
          asset = { ...asset, prompt: edit, sourcePrompt: edit, dependencies: [{ ...dep, editPrompt: edit }] }
        }
      }
      if (asset !== look) changes.set(look.id, asset)
    }
  }
  return changes.size ? { ...library, assets: library.assets.map(a => changes.get(a.id) ?? a) } : library
}
