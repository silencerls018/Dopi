import type { DramaAsset, DramaLibrary, DramaUsage } from './model'
import { referenceChange } from './wardrobeEdit'

export type IdentityRule =
  | { kind: 'separate' | 'merge'; sourceId: string; targetId: string }
  | { kind: 'split'; sourceId: string; targetId: string; name: string; editPrompt: string; uses: string[] }

export function identityUsageKey(u: DramaUsage) {
  return JSON.stringify([u.sceneId, u.fragment, u.roleKey])
}

function pair(a: IdentityRule, b: IdentityRule) {
  return (a.sourceId === b.sourceId && a.targetId === b.targetId) || (a.sourceId === b.targetId && a.targetId === b.sourceId)
}

function dependsOn(assets: DramaAsset[], id: string, on: string) {
  const byId = new Map(assets.map(a => [a.id, a]))
  const todo = [id]
  const visited = new Set<string>()
  while (todo.length) {
    const next = todo.pop()!
    if (next === on) return true
    if (visited.has(next)) continue
    visited.add(next)
    for (const dep of byId.get(next)?.dependencies ?? []) if (dep.sourceId) todo.push(dep.sourceId)
  }
  return false
}

function uniqueUsages(usages: DramaUsage[]) {
  return [...new Map(usages.map(u => [JSON.stringify([identityUsageKey(u), u.fit, u.state]), u])).values()]
}

function change(assets: DramaAsset[], rule: IdentityRule): DramaAsset[] {
  if (rule.kind === 'separate') return assets
  if (rule.sourceId === rule.targetId) throw new Error('请选择两项不同的资产')
  const source = assets.find(a => a.id === rule.sourceId)
  if (!source || source.archived) return assets
  const target = assets.find(a => a.id === rule.targetId)
  if (target?.userDeleted) return assets
  if (rule.kind === 'split') {
    const keys = new Set(rule.uses)
    const moved = source.usages.filter(u => keys.has(identityUsageKey(u)))
    if (!moved.length) return assets
    if (dependsOn(assets, source.id, rule.targetId)) throw new Error('拆分会让新版本循环引用底图')
    // A restored split target can already carry confirmed additions from other scenes.
    const usages = target && !target.archived ? uniqueUsages([...moved, ...target.usages]) : moved
    const sourcePrompt = source.category === 'character' ? referenceChange(rule.editPrompt) : source.prompt
    const split: DramaAsset = {
      ...source, ...target, id: rule.targetId, category: source.category, subject: source.subject, subjectId: source.subjectId,
      canonicalName: target?.canonicalName ?? rule.name, name: target?.name ?? rule.name,
      sourceName: rule.name, variant: rule.name, archived: false, referenceAliases: target?.referenceAliases,
      prompt: target && (target.writingProfile || target.prompt !== target.sourcePrompt) ? target.prompt : sourcePrompt,
      sourcePrompt, isLead: source.isLead, usages, scope: [...new Set(usages.map(u => u.sceneId))].join('、'),
      states: source.states.filter(s => moved.some(u => s.scenes.includes(u.sceneId))),
      dependencies: [{ sourceId: source.id, sourceName: source.canonicalName, editPrompt: rule.editPrompt }],
    }
    return [...assets.filter(a => a.id !== split.id).map(a => a.id === source.id
      ? { ...a, usages: a.usages.filter(u => !keys.has(identityUsageKey(u))) } : a), split]
  }
  if (!target) throw new Error('合并目标已不存在')
  if (source.category !== target.category) throw new Error('只能合并同一类别的资产')
  if (dependsOn(assets, source.id, target.id) || dependsOn(assets, target.id, source.id)) {
    throw new Error('两张卡已有底图与变体的依赖关系，请分别保留')
  }
  return assets.map(a => {
    if (a.id === source.id) return { ...a, archived: true }
    if (a.id === target.id) {
      const states = [...(a.archived ? [] : a.states), ...source.states]
      return {
        ...a, archived: false,
        usages: uniqueUsages([...(a.archived ? [] : a.usages), ...source.usages]),
        states: [...new Map(states.map(s => [JSON.stringify([s.label, s.scenes]), s])).values()],
      }
    }
    if (a.archived || !a.dependencies.some(d => d.sourceId === source.id)) return a
    return { ...a, dependencies: a.dependencies.map(d => d.sourceId === source.id ? { ...d, sourceId: target.id, sourceName: target.canonicalName } : d) }
  })
}

/** Apply saved decisions to a freshly normalized snapshot, in the order the editor made them. */
export function applyIdentityRules(library: DramaLibrary): DramaLibrary {
  let assets = library.assets
  const issues: string[] = []
  for (const rule of library.identityRules ?? []) {
    try { assets = change(assets, rule) }
    catch (e) { issues.push(e instanceof Error ? e.message : String(e)) }
  }
  return { ...library, assets, identityIssues: issues }
}

export function addIdentityRule(library: DramaLibrary, rule: IdentityRule): DramaLibrary {
  const rules = library.identityRules ?? []
  const source = library.assets.find(a => a.id === rule.sourceId && !a.archived)
  const target = library.assets.find(a => a.id === rule.targetId)
  if (!source || rule.sourceId === rule.targetId) throw new Error('所选资产已变更，请重新选择')
  if (rule.kind === 'split') {
    if (target || !rule.name.trim() || !rule.editPrompt.trim()) throw new Error('请填写独立版本名称和底图编辑指令')
    if (library.assets.some(a => !a.archived && a.category === source.category && [a.name, a.canonicalName].includes(rule.name))) {
      throw new Error('该类别已存在同名资产，请为新版本指定可区分的名称')
    }
    const uses = new Set(source.usages.map(identityUsageKey))
    if (!rule.uses.length || rule.uses.some(key => !uses.has(key))) throw new Error('请重新选择要拆分的使用片段')
  } else {
    if (!target || target.archived || target.category !== source.category) throw new Error('请选择同一类别的两项在用资产')
    if (rule.kind === 'separate' && rules.some(r => r.kind === 'separate' && pair(r, rule))) return library
  }
  // The latest explicit decision supersedes a prior "keep separate" for this pair.
  const next = [...rules.filter(r => !(r.kind === 'separate' && pair(r, rule))), rule]
  return { ...library, assets: change(library.assets, rule), identityRules: next }
}
