import { describe, expect, it } from 'vitest'
import type { CharacterRelation } from '../../../electron/shared/drama/characterRelations'
import { buildCharacterGraph } from './characterGraph'
import { focusedRelations, overviewRelations, roleScenes } from './characterRelationIndex'
import type { DramaLibrary } from './model'

const roles = [
  { key: 'a', name: '林岚', type: '主角', faction: '海边小镇' },
  { key: 'b', name: '林青', type: '配角' },
  { key: 'c', name: '同名旅客', type: '配角' },
  { key: 'd', name: '同名旅客', type: '配角' },
  { key: 'e', name: '司机', type: '配角' },
]
const scenes = ['1-2', '1-10', '尾声']
const evidence: CharacterRelation[] = [
  { from: 'a', to: 'b', sceneId: '尾声', label: '确认养母与养子关系', quote: '你是我的母亲。', direction: 'mutual' },
  { from: 'b', to: 'a', sceneId: '1-2', label: '递车票', quote: '林青把车票交给了林岚。', direction: 'directed' },
  { from: 'a', to: 'b', sceneId: '1-2', label: '道谢', quote: '林岚道谢。', direction: 'directed' },
  { from: 'c', to: 'a', sceneId: '1-2', label: '对峙', quote: '旅客与林岚对峙。' },
  { from: 'a', to: 'd', sceneId: '1-10', label: '指着远处相拥的母子', quote: '林岚向旅客指出母子二人。' },
  { from: 'a', to: 'c', sceneId: '尾声', label: '提及事故现场的那名旅客', quote: '林岚回想起那名旅客。' },
]
const row = (role_key: string, fragment: string, sc = '1-2') => ({
  role_key, sc, scname: fragment ? '车站 · ' + fragment : '车站',
})
const raw = {
  roles, scene_index: scenes.map(sc => ({ sc, scname: '车站' })),
  rows: [
    row('a', '候车', '1-10'), row('b', '候车', '1-10'), row('b', '候车'),
    row('a', '候车'), row('a', '候车'), row('a', '上车'), row('b', '上车'),
    row('c', '出站'), row('e', ''), row('a', ''), row('a', '回忆', '尾声'),
  ],
  meta: { character_relations: evidence },
  source_check: Object.fromEntries(scenes.map(sc => [sc, evidence.filter(r => r.sceneId === sc)])),
}
const library: DramaLibrary = {
  version: 1, title: '车站', assets: [], cast: roles, characterRelations: evidence,
  scenes: scenes.map(id => ({ id, name: '车站', fragments: [] })),
}

describe('人物聚焦与全剧总览', () => {
  it('groups both action directions and shared identities by role key, preserving original evidence and script order', () => {
    for (const graph of [buildCharacterGraph(raw), buildCharacterGraph(undefined, library)]) {
      const focus = focusedRelations(graph, 'relations', '', 'a')
      expect(focus.map(pair => pair.other)).toEqual(['b', 'c', 'd'])
      expect(focus[0]).toMatchObject({ label: '养母与养子', tone: 'family', scenes: ['1-2', '尾声'] })
      expect(focus[0].evidence).toEqual([evidence[1], evidence[2], evidence[0]])
      expect(focus[1]).toMatchObject({ label: '对峙', tone: 'conflict' })
      expect(focus[2]).toMatchObject({ label: '互动', tone: 'interaction' })
      expect(graph.relations).toEqual(evidence)
      const index = overviewRelations(graph)
      expect(index.size).toBe(5)
      expect(index.get('a')).toEqual(focus)
      expect(index.get('b')).toEqual([{ ...focus[0], other: 'a' }])
      expect(index.get('e')).toEqual([])
      expect(focusedRelations(graph, 'relations', '', 'missing')).toEqual([])
      expect(focusedRelations(graph, 'relations', '1-2', 'a')[0]).toMatchObject({
        other: 'b', tone: 'interaction', scenes: ['1-2'], evidence: [evidence[1], evidence[2]],
      })
    }
  })

  it('keeps distinct appearances apart from plot references, and deduplicates repeated rows within a scene or fragment', () => {
    const graph = buildCharacterGraph(raw)
    expect(roleScenes(graph, 'a')).toEqual(scenes)
    expect(roleScenes(graph, 'c')).toEqual(['1-2'])
    expect(roleScenes(graph, 'd')).toEqual([])
    expect(focusedRelations(graph, 'scene', '尾声', 'a')).toEqual([])
    expect(focusedRelations(graph, 'relations', '尾声', 'a').map(pair => pair.other)).toEqual(['b', 'c'])
    const sameScene = focusedRelations(graph, 'scene', '', 'a')
    expect(sameScene.map(pair => pair.other)).toEqual(['b', 'c', 'e'])
    expect(sameScene[0]).toMatchObject({ label: '2 场', tone: 'common', scenes: ['1-2', '1-10'], evidence: [] })
    const fragments = focusedRelations(graph, 'fragment', '', 'a')
    expect(fragments).toHaveLength(1)
    expect(fragments[0]).toMatchObject({ other: 'b', label: '3 段', tone: 'common', evidence: [] })
    expect([...fragments[0].fragments]).toEqual([['1-2', new Set(['候车', '上车'])], ['1-10', new Set(['候车'])]])
    expect(focusedRelations(graph, 'fragment', '1-2', 'b')[0]).toMatchObject({ other: 'a', label: '2 段' })
    expect(focusedRelations(graph, 'scene', '', '')).toEqual([])
  })

  it('keeps faction on raw and imported roles without leaking it to a different character with a reused key', () => {
    const draft = { roles: [{ key: 'a', name: '林岚' }] }
    expect(buildCharacterGraph(raw).roles.get('a')?.faction).toBe('海边小镇')
    expect(buildCharacterGraph(draft, library).roles.get('a')?.faction).toBe('海边小镇')
    const other = { roles: [{ key: 'a', name: '另一人' }] }
    expect(buildCharacterGraph(other, library).roles.get('a')?.faction).toBeUndefined()
  })

  it('uses unambiguous titles only and keeps the complete text for long action labels', () => {
    const pair = (...labels: string[]) => {
      const rows = labels.map(label => ({ ...evidence[0], label }))
      return focusedRelations(buildCharacterGraph(undefined, { ...library, characterRelations: rows }), 'relations', '', 'a')[0]
    }
    expect(pair('舅舅与外甥')).toMatchObject({ tone: 'family', label: '舅舅与外甥' })
    expect(pair('生母与儿子')).toMatchObject({ tone: 'family', label: '生母与儿子' })
    expect(pair('师徒关系')).toMatchObject({ tone: 'interaction', label: '师徒' })
    const actions = ['出示父亲当年的照片', '提及多年前失散的兄妹']
    const result = pair(...actions)
    expect(result).toMatchObject({ tone: 'interaction', label: '2 条' })
    expect(result.evidence.map(item => item.label)).toEqual(actions)
  })

  it('only uses an unambiguous profile to describe an existing pair, never to create links or override a scene', () => {
    const cast = [
      { ...roles[0], name: '苏菲·陈' },
      { ...roles[1], intro: '苏菲的冒险伙伴，协助寻找车票。' },
      { ...roles[2], intro: '苏菲的同学。' },
    ]
    const characterRelations = [{ ...evidence[1], label: '协助伙伴寻找车票' }]
    const graph = buildCharacterGraph(undefined, { ...library, cast, characterRelations })
    expect(focusedRelations(graph, 'relations', '', 'a')).toMatchObject([{ label: '伙伴', other: 'b' }])
    expect(overviewRelations(graph).get('b')?.[0].label).toBe('伙伴')
    expect(focusedRelations(graph, 'relations', '1-2', 'a')[0].label).not.toBe('伙伴')
    const ambiguous = buildCharacterGraph(undefined, { ...library, characterRelations,
      cast: [...cast, { ...roles[3], name: '苏菲·罗' }] })
    expect(focusedRelations(ambiguous, 'relations', '', 'a')[0].label).not.toBe('伙伴')
  })
})
