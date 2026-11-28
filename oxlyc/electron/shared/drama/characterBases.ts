import type { RawProject } from './originalBreakdownMerge'
import type { DramaAsset, DramaLibrary } from './model'
import { referenceChange, wardrobeEditPrompt } from './wardrobeEdit'
import type { DramaPromptLanguage } from './promptLanguage'

// Preserve the scripted moment and its framing when normalizing built-in drafts.
export function basicPortraitPrompt(text: string, language?: DramaPromptLanguage) {
  const form = language === 'en' ? 'A single live-action film still. The character appears only once in the frame. ' : '单幅真人电影剧照，画面中只出现一次该角色。'
  const trimmed = text.trim().replace(/^单人正面全身形象照，人物从头到脚完整入画。\s*/u, '')
  const body = trimmed.startsWith(form) ? trimmed.slice(form.length).trim() : trimmed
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
    const prompt = analysisOnly ? '' : dep ? dep.editPrompt : builtin
      ? basicPortraitPrompt(asset.prompt.trim() || (typeof description === 'string' ? description : '')) : asset.prompt
    if (dep) edits.set(name, { ...object(edits.get(name)), source_asset: dep.sourceName,
      ...(dep.editKind && { edit_kind: dep.editKind }), ...(dep.editPrompt && { changes: dep.editPrompt, edit_prompt: dep.editPrompt }) })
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

/** Link only looks with an unambiguous role identity. Explicit links may already describe a sequence of edits. */
export function ensureCharacterBases(library: DramaLibrary, previous?: DramaLibrary | null, analysisOnly = false): DramaLibrary {
  const groups = new Map<string, DramaAsset[]>()
  for (const asset of library.assets) {
    if (asset.archived || asset.category !== 'character' || !asset.subjectId.startsWith('role:')) continue
    const looks = groups.get(asset.subjectId) ?? []
    looks.push(asset)
    groups.set(asset.subjectId, looks)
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
        const editPrompt = analysisOnly && !look.prompt.trim() ? '' : lookChange(look)
        asset = { ...look, dependencies: [{ sourceId: base.id, sourceName: base.canonicalName, editPrompt }] }
      }
      if (asset.dependencies.length === 1 && asset.prompt === asset.sourcePrompt && (!analysisOnly || !!asset.prompt)) {
        const dep = asset.dependencies[0]
        const edit = (wardrobeEditPrompt(asset) ?? referenceChange(dep.editPrompt)) || (dep.editPrompt ? lookChange(asset) : '')
        if (edit !== asset.prompt || edit !== dep.editPrompt) {
          asset = { ...asset, prompt: edit, sourcePrompt: edit, dependencies: [{ ...dep, editPrompt: edit }] }
        }
      }
      if (asset !== look) changes.set(look.id, asset)
    }
  }
  return changes.size ? { ...library, assets: library.assets.map(a => changes.get(a.id) ?? a) } : library
}
