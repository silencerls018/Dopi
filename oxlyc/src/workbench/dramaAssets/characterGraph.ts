import { isBidirectionalRelation, readCharacterRelations, type CharacterRelation } from '../../../electron/shared/drama/characterRelations'
import { graphAssetIndex } from './characterGraphAssets'
import type { LibraryDocument } from './librarySession'
import type { DramaCastRole, DramaLibrary } from './model'
export { characterGraphPortrait, type CharacterGraphAsset } from './characterGraphAssets'

export type GraphMode = 'relations' | 'scene' | 'fragment'
type Role = Pick<DramaCastRole, 'key' | 'name' | 'type' | 'faction' | 'intro'>
type Appearance = { roleKey: string; sceneId: string; fragment: string }
type Scene = { id: string; name: string }
export type GraphEdge = {
  id: string
  from: string
  to: string
  bidirectional: boolean
  /** Lane displacement measured on the left normal from this edge's from to its to. */
  parallelOffset: number
  scenes: Set<string>
  fragments: Map<string, Set<string>>
  evidence: CharacterRelation[]
}
function objects(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(row => row && typeof row === 'object' && !Array.isArray(row)) : []
}
const text = (value: unknown) => typeof value === 'string' ? value : ''
const dictionary = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

export function buildCharacterGraph(raw?: Record<string, unknown>, library?: DramaLibrary, script?: string, document?: LibraryDocument | null) {
  const roles = new Map<string, Role>()
  const scenes = new Map<string, Scene>()
  const appearances = new Map<string, Appearance>()
  function noteAppearance(roleKey: string, sceneId: string, fragment: string) {
    if (!roles.has(roleKey) || !sceneId) return
    appearances.set(JSON.stringify([roleKey, sceneId, fragment]), { roleKey, sceneId, fragment })
  }
  for (const role of library?.cast || []) roles.set(role.key, role)
  for (const row of objects(raw?.roles)) {
    const key = text(row.key), name = text(row.name)
    if (!key || !name) continue
    const previous = roles.get(key)
    const faction = text(row.faction).trim() || (previous?.name === name ? previous.faction : undefined)
    const intro = text(row.intro).trim() || (previous?.name === name ? previous.intro : undefined)
    roles.set(key, { key, name, type: text(row.type), ...(faction && { faction }), ...(intro && { intro }) })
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
  for (const asset of library?.assets || []) {
    if (asset.archived) continue
    if (asset.subjectId?.startsWith('role:')) {
      const key = asset.subjectId.slice(5)
      if (!roles.has(key)) roles.set(key, { key, name: asset.subject, type: asset.isLead ? '主角' : '' })
    }
    for (const usage of asset.usages) {
      if (!usage.roleKey) continue
      if (!roles.has(usage.roleKey)) roles.set(usage.roleKey, { key: usage.roleKey, name: usage.roleName, type: '' })
      if (!raw) noteAppearance(usage.roleKey, usage.sceneId, usage.fragment)
    }
  }
  const assetsByRole = graphAssetIndex(library, raw, roles, document)
  for (const [key, assets] of assetsByRole) {
    for (const asset of assets) for (const id of asset.sceneIds) noteAppearance(key, id, '')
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
  const edgesByPair = new Map<string, GraphEdge[]>()
  function edgeFor(a: string, b: string, bidirectional: boolean): GraphEdge {
    const [from, to] = bidirectional && a > b ? [b, a] : [a, b]
    const id = JSON.stringify([from, to, bidirectional])
    let edge = edges.get(id)
    if (!edge) {
      edge = { id, from, to, bidirectional, parallelOffset: 0, scenes: new Set(), fragments: new Map(), evidence: [] }
      edges.set(id, edge)
      if (mode === 'relations') {
        const pairKey = JSON.stringify(a < b ? [a, b] : [b, a])
        const siblings = edgesByPair.get(pairKey) || []
        siblings.push(edge)
        edgesByPair.set(pairKey, siblings)
      }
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
      const edge = edgeFor(relation.from, relation.to, isBidirectionalRelation(relation))
      edge.evidence.push(relation)
      edge.scenes.add(relation.sceneId)
    }
    for (const siblings of edgesByPair.values()) {
      if (siblings.length === 1) continue
      // Keep a mutual edge between opposing actions and assign the same lanes
      // regardless of the order in which scenes or pieces of evidence arrived.
      const direction = (edge: GraphEdge) => edge.bidirectional ? 0 : edge.from < edge.to ? -1 : 1
      siblings.sort((a, b) => direction(a) - direction(b))
      siblings.forEach((edge, index) => {
        const lane = index - (siblings.length - 1) / 2
        edge.parallelOffset = edge.from < edge.to ? lane : -lane
      })
    }
  } else {
    for (const group of groups.values()) {
      if (focus && !group.cast.has(focus)) continue
      const others = [...group.cast]
      for (const a of focus ? [focus] : others) {
        for (const b of others) {
          if (focus ? b === a : a >= b) continue
          const edge = edgeFor(a, b, true)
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
