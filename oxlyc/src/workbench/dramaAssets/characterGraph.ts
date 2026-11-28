import { readCharacterRelations, type CharacterRelation } from '../../../electron/shared/drama/characterRelations'
import type { DramaLibrary } from './model'

export type GraphMode = 'relations' | 'scene' | 'fragment'
type Role = { key: string; name: string; type: string }
type Appearance = { roleKey: string; sceneId: string; fragment: string }
type Scene = { id: string; name: string }
export type GraphEdge = {
  id: string
  from: string
  to: string
  scenes: Set<string>
  fragments: Map<string, Set<string>>
  evidence: CharacterRelation[]
}
function objects(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(row => row && typeof row === 'object' && !Array.isArray(row)) : []
}
const text = (value: unknown) => typeof value === 'string' ? value : ''
const dictionary = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export function buildCharacterGraph(raw?: Record<string, unknown>, library?: DramaLibrary, script?: string) {
  const roles = new Map<string, Role>()
  const scenes = new Map<string, Scene>()
  const appearances = new Map<string, Appearance>()
  function noteAppearance(roleKey: string, sceneId: string, fragment: string) {
    if (!roles.has(roleKey) || !sceneId) return
    appearances.set(JSON.stringify([roleKey, sceneId, fragment]), { roleKey, sceneId, fragment })
  }
  for (const role of library?.cast || []) roles.set(role.key, role)
  for (const row of objects(raw?.roles)) {
    if (text(row.key) && text(row.name)) roles.set(text(row.key), { key: text(row.key), name: text(row.name), type: text(row.type) })
  }
  for (const scene of library?.scenes || []) scenes.set(scene.id, scene)
  for (const row of objects(raw?.scene_index)) {
    if (text(row.sc)) scenes.set(text(row.sc), { id: text(row.sc), name: text(row.scname) })
  }
  for (const row of objects(raw?.rows)) {
    const sceneId = text(row.sc)
    const [name, ...parts] = text(row.scname).split(' · ')
    if (sceneId && !scenes.has(sceneId)) scenes.set(sceneId, { id: sceneId, name })
    noteAppearance(text(row.role_key), sceneId, parts.join(' · '))
  }
  const assetsByRole = new Map<string, { id: string; name: string; sceneIds: Set<string> }[]>()
  for (const asset of library?.assets || []) {
    if (asset.archived) continue
    const owners = new Set<string>()
    if (asset.subjectId.startsWith('role:')) {
      const key = asset.subjectId.slice(5)
      owners.add(key)
      if (!roles.has(key)) roles.set(key, { key, name: asset.subject, type: asset.isLead ? '主角' : '' })
    }
    for (const usage of asset.usages) {
      if (!usage.roleKey) continue
      if (!roles.has(usage.roleKey)) roles.set(usage.roleKey, { key: usage.roleKey, name: usage.roleName, type: '' })
      if (!raw) noteAppearance(usage.roleKey, usage.sceneId, usage.fragment)
      owners.add(usage.roleKey)
    }
    if (asset.category !== 'character') continue
    for (const key of owners) {
      const list = assetsByRole.get(key) || []
      list.push({ id: asset.id, name: asset.name, sceneIds: new Set(asset.usages.filter(u => u.roleKey === key).map(u => u.sceneId)) })
      assetsByRole.set(key, list)
    }
  }
  let relations = library?.characterRelations || []
  if (raw) {
    const checks = { ...dictionary(raw.dopi_partial_source_check), ...dictionary(raw.source_check) }
    relations = readCharacterRelations(dictionary(raw.meta).character_relations, new Set(roles.keys()), new Set(scenes.keys()), checks, script)
  } else if (relations.some(r => !roles.has(r.from) || !roles.has(r.to) || !scenes.has(r.sceneId))) {
    throw new Error('人物关系引用的角色或场次已缺失，请重新导入工作稿。')
  }
  return { roles, scenes, appearances: [...appearances.values()], relations, assetsByRole }
}
export type CharacterGraph = ReturnType<typeof buildCharacterGraph>

export function projectCharacterGraph(graph: CharacterGraph, mode: GraphMode, sceneId: string, focus = '') {
  const edges = new Map<string, GraphEdge>()
  const present = new Set<string>()
  function edgeFor(a: string, b: string): GraphEdge {
    const [from, to] = a < b ? [a, b] : [b, a]
    const id = JSON.stringify([from, to])
    let edge = edges.get(id)
    if (!edge) {
      edge = { id, from, to, scenes: new Set(), fragments: new Map(), evidence: [] }
      edges.set(id, edge)
    }
    return edge
  }
  const groups = new Map<string, { scene: string; fragment: string; cast: Set<string> }>()
  for (const row of graph.appearances) {
    if (sceneId && sceneId !== row.sceneId) continue
    present.add(row.roleKey)
    if (mode === 'relations' || (mode === 'fragment' && !row.fragment)) continue
    const fragment = mode === 'fragment' ? row.fragment : ''
    const key = JSON.stringify([row.sceneId, fragment])
    const group = groups.get(key) || { scene: row.sceneId, fragment, cast: new Set<string>() }
    group.cast.add(row.roleKey)
    groups.set(key, group)
  }
  if (mode === 'relations') {
    for (const relation of graph.relations) {
      if (sceneId && relation.sceneId !== sceneId) continue
      present.add(relation.from)
      present.add(relation.to)
      if (focus && focus !== relation.from && focus !== relation.to) continue
      const edge = edgeFor(relation.from, relation.to)
      edge.evidence.push(relation)
      edge.scenes.add(relation.sceneId)
    }
  } else {
    for (const group of groups.values()) {
      if (focus && !group.cast.has(focus)) continue
      const others = [...group.cast]
      for (const a of focus ? [focus] : others) {
        for (const b of others) {
          if (focus ? b === a : a >= b) continue
          const edge = edgeFor(a, b)
          edge.scenes.add(group.scene)
          if (group.fragment) {
            const fragments = edge.fragments.get(group.scene) || new Set<string>()
            fragments.add(group.fragment)
            edge.fragments.set(group.scene, fragments)
          }
        }
      }
    }
  }
  const connected = new Set([...edges.values()].flatMap(edge => [edge.from, edge.to]))
  const roles = [...graph.roles.values()].filter(role => (!sceneId || present.has(role.key)) && (!focus || focus === role.key || connected.has(role.key)))
  return { roles, edges: [...edges.values()] }
}
