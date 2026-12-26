import type { DramaAsset, DramaLibrary } from '../shared/drama/model'
import { digest } from './analysisStore'

type Role = NonNullable<DramaLibrary['cast']>[number]
const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
const typedName = (asset: DramaAsset, name = asset.canonicalName) => asset.category + ':' + normalize(name)
const roleKey = (asset: DramaAsset) => asset.category === 'character' && asset.subjectId.startsWith('role:')
  ? asset.subjectId.slice('role:'.length) : ''
const reviewId = (asset: DramaAsset) => 'drama-review-' + digest([asset.category, asset.canonicalName, asset.subjectId, asset.subject])

function groupBy<T>(items: T[], keyOf: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const rows = groups.get(key) ?? []
    rows.push(item)
    groups.set(key, rows)
  }
  return groups
}

function roleIndex(library: DramaLibrary) {
  const roles = new Map(library.cast?.map(role => [role.key, role]))
  // Older libraries can retain the role on the card even when the cast is absent.
  for (const asset of library.assets) {
    const key = roleKey(asset)
    if (!key || key.startsWith('supplement:') || roles.has(key)) continue
    const name = asset.usages.find(u => u.roleKey === key)?.roleName || asset.subject
    if (name) roles.set(key, { key, name, type: '' })
  }
  return roles
}

/** Role keys belong to one breakdown. Keep the project's keys when two independent
 * signals agree, and never collapse two roles from the same delivery. */
function alignRoles(incoming: DramaLibrary, previous: DramaLibrary, active: DramaAsset[], decisions: Map<string, DramaAsset>) {
  const previousRoles = roleIndex(previous)
  const roles = [...roleIndex(incoming).values()]
  const byName = (role: Role) => normalize(role.name)
  const priorNames = groupBy([...previousRoles.values()], byName)
  const byKey = groupBy([...previousRoles.values()], role => normalize(role.key))
  const names = groupBy(roles, byName)
  const priorLooks = groupBy(active.filter(a => roleKey(a)), roleKey)
  const looks = groupBy(incoming.assets.filter(a => roleKey(a)), roleKey)
  const mapped = new Map<string, string>()
  const uncertain = new Map<string, DramaAsset[]>()
  const assigned = new Set(roles.map(role => role.key))
  const occupied = new Set([...previousRoles.keys(), ...assigned])
  for (const role of roles) {
    const chosen = new Set(looks.get(role.key)?.flatMap(a => {
      const card = decisions.get(a.id)
      return card && !card.identityReview && roleKey(card) ? [roleKey(card)] : []
    }))
    const [resolved] = chosen
    if (chosen.size === 1 && !assigned.has(resolved)) {
      mapped.set(role.key, resolved)
      assigned.add(resolved)
      continue
    }
    const exact = previousRoles.get(role.key)
    if (exact && byName(exact) === byName(role)) continue
    const named = priorNames.get(byName(role)) ?? []
    const keyed = byKey.get(normalize(role.key)) ?? []
    const prior = named[0]
    if (!exact && named.length === 1 && names.get(byName(role))?.length === 1 && !assigned.has(prior.key)) {
      const known = new Set(priorLooks.get(prior.key)?.map(a => typedName(a)))
      const sameLook = looks.get(role.key)?.some(a => known.has(typedName(a)))
      // Sequential extras such as guard_1 and guard_2 can share both the name and the outfit.
      const numbered = /\d$/u.test(role.key) || /\d$/u.test(prior.key)
      if ((keyed.length === 1 && keyed[0] === prior) || (!keyed.length && sameLook && !numbered)) {
        mapped.set(role.key, prior.key)
        assigned.add(prior.key)
        continue
      }
    }
    const candidates = [...new Set([...named, ...keyed])].flatMap(item => priorLooks.get(item.key) ?? [])
    if (candidates.length) uncertain.set(role.key, candidates)
    if (exact) {
      // The same shorthand now denotes another person. Allocate a separate key
      // even if the earlier character never had a card (off-screen roles).
      const stem = 'analysis-' + digest([role.key, role.name])
      let key = stem
      for (let i = 2; assigned.has(key) || occupied.has(key) && previousRoles.get(key)?.name !== role.name; i++) key = stem + '-' + i
      occupied.add(key)
      assigned.add(key)
      mapped.set(role.key, key)
    }
  }
  const key = (source: string) => mapped.get(source) ?? source
  return { key, name: (source: string) => previousRoles.get(key(source))?.name, uncertain }
}

function reviewCard(asset: DramaAsset, id: string, matches: DramaAsset[], reserved: Set<string>) {
  const suffix = asset.usages[0]?.sceneId || '独立版本'
  const stem = asset.canonicalName + '（' + suffix + '）'
  let name = stem
  for (let i = 2; reserved.has(typedName(asset, name)); i++) name = stem + ' · ' + i
  reserved.add(typedName(asset, name))
  const identityReview = {
    originalName: asset.canonicalName,
    candidateIds: [...new Set(matches.map(a => a.id))],
    reason: asset.category === 'character' ? '角色编号、姓名或造型无法唯一对应，已单独保留。' : '名称与已有资产或别名重合，已单独保留。',
  }
  return { ...asset, id, canonicalName: name, name, sourceName: name, identityReview }
}

/** Resolve all destinations before remapping dependencies. No previous card,
 * role, or saved draft is mutated, including when the operation is retried. */
export function reconcileAnalysisIdentities(incoming: DramaLibrary, previous: DramaLibrary): DramaLibrary {
  const active = previous.assets.filter(a => !a.archived && !a.userDeleted && !a.identityReview)
  const byId = new Map(previous.assets.map(a => [a.id, a]))
  const byName = groupBy(active, a => typedName(a))
  const aliases = groupBy(active.flatMap(asset => [asset.name, ...(asset.referenceAliases ?? [])]
    .map(name => ({ key: typedName(asset, name), asset }))), row => row.key)
  const retired = new Set(previous.assets.filter(a => a.archived || a.userDeleted).map(a => typedName(a)))
  const reserved = new Set([...aliases.keys(), ...previous.assets.map(a => typedName(a)), ...incoming.assets.map(a => typedName(a))])
  const merged = new Map(previous.identityRules?.flatMap(rule =>
    rule.kind === 'merge' ? [[rule.sourceId, rule.targetId] as const] : []))

  function destination(id: string) {
    const visited = new Set<string>()
    while (merged.has(id) && !visited.has(id)) {
      visited.add(id)
      id = merged.get(id)!
    }
    const result = byId.get(id)
    return result && !result.userDeleted && !result.archived ? result : undefined
  }

  const decisions = new Map<string, DramaAsset>()
  const skipped = new Set<string>()
  const stableIds = new Map(incoming.assets.map(a => [a.id, reviewId(a)]))
  for (const asset of incoming.assets) {
    const old = byId.get(stableIds.get(asset.id)!) ?? byId.get(asset.id)
    if (old && (old.archived || old.userDeleted || old.id !== asset.id)) {
      // A user may have adopted, merged, or retired the independent card.
      const saved = !old.userDeleted && destination(old.id)
      if (saved && saved.category === asset.category) decisions.set(asset.id, saved)
      else skipped.add(asset.id)
    } else if (retired.has(typedName(asset))) skipped.add(asset.id)
  }
  const roles = alignRoles(incoming, previous, active, decisions)
  const destinations = new Map<string, DramaAsset>()
  const assets: DramaAsset[] = []
  for (const raw of incoming.assets) {
    if (skipped.has(raw.id)) continue
    const key = roleKey(raw)
    const asset = {
      ...raw,
      subjectId: key ? 'role:' + roles.key(key) : raw.subjectId,
      usages: raw.usages.map(u => u.roleKey
        ? { ...u, roleKey: roles.key(u.roleKey), roleName: roles.name(u.roleKey) ?? u.roleName } : u),
    }
    const existing = byId.get(raw.id)
    const name = typedName(raw)
    let target = decisions.get(raw.id)
    if (!target) {
      const standard = byName.get(name) ?? []
      const matches = standard.length ? standard : (aliases.get(name) ?? []).map(row => row.asset)
      const ambiguous = roles.uncertain.get(key) ?? []
      const same = standard.length === 1 && standard[0]
      const stageConflict = same && same.ageStage && asset.ageStage && same.ageStage !== asset.ageStage
      if (!ambiguous.length && !stageConflict && same && (asset.category !== 'character' || same.subjectId === asset.subjectId ||
        same.subjectId.startsWith('role:supplement:') && normalize(same.subject) === normalize(asset.subject))) {
        target = same
      } else if (matches.length || ambiguous.length) {
        target = reviewCard(asset, stableIds.get(raw.id)!, matches.length ? matches : ambiguous, reserved)
      } else if (existing) {
        target = reviewCard(asset, stableIds.get(raw.id)!, existing.category === asset.category && !existing.identityReview ? [existing] : [], reserved)
      } else {
        target = aliases.has(typedName(asset, asset.name)) ? { ...asset, name: asset.canonicalName, sourceName: asset.canonicalName } : asset
      }
    }
    destinations.set(raw.id, target)
    assets.push(byId.has(target.id) ? { ...asset, id: target.id, canonicalName: target.canonicalName } : target)
  }

  return {
    ...incoming,
    cast: incoming.cast?.map(role => ({ ...role, key: roles.key(role.key) })),
    characterRelations: incoming.characterRelations?.map(r => ({ ...r, from: roles.key(r.from), to: roles.key(r.to) })),
    assets: assets.map(asset => ({ ...asset, dependencies: asset.dependencies.flatMap(dep => {
      if (!dep.sourceId) return [dep]
      const source = destinations.get(dep.sourceId)
      if (!source || source.id === asset.id || asset.identityReview?.candidateIds.includes(source.id)) return []
      return [{ ...dep, sourceId: source.id, sourceName: source.canonicalName }]
    }) })),
  }
}
