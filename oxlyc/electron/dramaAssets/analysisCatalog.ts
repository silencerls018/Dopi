import type { PromptProfile, RawProject } from '../shared/drama/originalBreakdownMerge'

const pools = ['人物资产', '场景资产', '道具资产'] as const
type Pool = typeof pools[number]
const aliasKinds = { 人物资产: '', 场景资产: 'scene', 道具资产: 'prop' }
function dict(value: unknown): RawProject {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as RawProject : {}
}
function own(parent: unknown, key: string) {
  const table = dict(parent)
  return Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined
}
function put(parent: RawProject, key: string, value: unknown) {
  Object.defineProperty(parent, key, { value, writable: true, enumerable: true, configurable: true })
}
function branch(parent: RawProject, key: string) {
  const obj = dict(own(parent, key))
  put(parent, key, obj)
  return obj
}
function array(value: unknown): unknown[] { return Array.isArray(value) ? value : [] }

/** Import only referenced catalog entries into the merge base, so a scene submission needs no copy of the old script. */
export function includeProjectReferences(
  delta: RawProject, draftRaw: RawProject | null, existingRaw: RawProject | undefined, profile: PromptProfile,
): RawProject | null {
  if (!existingRaw) return draftRaw
  const base: RawProject = structuredClone(draftRaw ?? { meta: { prompt_profile: profile } })
  const assets = branch(base, 'assets'), meta = branch(base, 'meta')
  const oldMeta = dict(existingRaw.meta)
  for (const field of ['title', 'source', 'style', 'date', 'episode_label', 'negative_prompt']) {
    if (meta[field] === undefined && oldMeta[field] !== undefined) meta[field] = structuredClone(oldMeta[field])
  }
  const oldDefault = oldMeta.prompt_profile ?? { mode: 'builtin', source: 'prompt-skill', fingerprint: '' }
  const oldRoles = new Map(array(existingRaw.roles).map(r => [dict(r).key, dict(r)]))
  const roles = array(base.roles).map(dict)
  base.roles = roles
  const roleKeys = new Set(roles.map(r => r.key))
  const includeRole = (key: unknown) => {
    const role = oldRoles.get(key)
    if (role && !roleKeys.has(key)) { roles.push(structuredClone(role)); roleKeys.add(key) }
  }
  const owners = new Map<string, Set<string>>()
  for (const entry of array(existingRaw.rows).map(dict)) {
    if (typeof entry.asset !== 'string' || typeof entry.role_key !== 'string') continue
    const keys = owners.get(entry.asset) ?? new Set()
    keys.add(entry.role_key)
    owners.set(entry.asset, keys)
  }
  const indexes = new Map(pools.map(pool => {
    const rows = array(assets[pool]).filter(Array.isArray)
    assets[pool] = rows
    const existing = array(own(existingRaw.assets, pool)).filter(Array.isArray)
    return [pool, { rows, known: new Set(rows.map(r => r[0])), existing: new Map(existing.map(r => [r[0], r])) }] as const
  }))
  function add(pool: Pool, text: unknown, used = false) {
    if (typeof text !== 'string' || !text) return
    const kind = aliasKinds[pool]
    const oldAlias = own(own(existingRaw!.canon, kind), text)
    const alias = own(own(base.canon, kind), text) ?? own(own(delta.canon, kind), text) ?? oldAlias
    const name = typeof alias === 'string' ? alias : text
    const index = indexes.get(pool)!
    if (oldAlias === name && name !== text && (index.known.has(name) || index.existing.has(name))) {
      put(branch(branch(base, 'canon'), kind), text, name)
    }
    if (index.known.has(name)) return
    const row = index.existing.get(name)
    if (!row) return
    index.known.add(name)
    index.rows.push([name, used ? '' : '制作参考', row[2]])
    const oldProfile = own(own(oldMeta.asset_prompt_profiles, pool), name) ?? oldDefault
    put(branch(branch(meta, 'asset_prompt_profiles'), pool), name, structuredClone(oldProfile))
    const spec = { ...dict(own(own(existingRaw!.asset_versions, pool), name)) }
    delete spec.states // The new breakdown will supply the states that actually occur in its selected scenes.
    if (pool === '人物资产') {
      const keys = owners.get(name)
      if (!spec.role_key && keys?.size === 1) spec.role_key = [...keys][0]
      includeRole(spec.role_key)
      const look = own(existingRaw!.looks, name)
      if (look !== undefined) put(branch(base, 'looks'), name, structuredClone(look))
    }
    if (Object.keys(spec).length) put(branch(branch(base, 'asset_versions'), pool), name, structuredClone(spec))
    add(pool, spec.source_asset)
    const editField = pool === '人物资产' ? 'look_edits' : pool === '道具资产' ? 'prop_edits' : ''
    const edit = dict(own(existingRaw![editField], name))
    if (editField && Object.keys(edit).length) {
      put(branch(base, editField), name, structuredClone(edit))
      add('人物资产', edit.source_asset ?? edit.person_asset)
    }
  }
  const usage = (value: unknown) => {
    const item = dict(value)
    includeRole(item.role_key)
    add('人物资产', item.asset, true)
    for (const name of array(item.scenes)) add('场景资产', name, true)
    for (const name of array(item.props)) add('道具资产', name, true)
  }
  for (const row of array(delta.rows)) usage(row)
  for (const scene of array(delta.scene_index)) {
    usage(scene)
    for (const fragment of array(dict(scene).public_fragments)) usage(fragment)
  }
  for (const entries of Object.values(dict(delta.source_check))) {
    for (const entry of array(entries)) {
      usage(entry)
      for (const [key, name] of Object.entries(dict(dict(entry).cast))) {
        includeRole(key)
        add('人物资产', name, true)
      }
    }
  }
  for (const relation of array(dict(delta.meta).character_relations).map(dict)) {
    includeRole(relation.from); includeRole(relation.to)
  }
  for (const pool of pools) {
    for (const row of array(own(delta.assets, pool)).filter(Array.isArray)) add(pool, row[0], true)
    for (const [name, spec] of Object.entries(dict(own(delta.asset_versions, pool)))) {
      add(pool, name); add(pool, dict(spec).source_asset); includeRole(dict(spec).role_key)
    }
  }
  for (const edit of Object.values(dict(delta.look_edits))) add('人物资产', dict(edit).source_asset)
  for (const edit of Object.values(dict(delta.prop_edits))) add('人物资产', dict(edit).person_asset)
  return base
}
