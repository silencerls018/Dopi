import { describe, expect, it } from 'vitest'
import { buildCharacterGraph, projectCharacterGraph } from './characterGraph'
import { layoutCharacters } from './characterGraphLayout'
import { mergeBreakdownUnit } from './originalBreakdownMerge'
import { importDramaMasterTable } from './model'

const profile = { mode: 'builtin' as const, source: 'prompt-skill', fingerprint: '' }
const cast = [{ key: 'a', name: '林岚', type: '主角' }, { key: 'b', name: '周叔', type: '配角' }, { key: 'c', name: '队长', type: '配角' }]
function segment(sc: string, label: string, quote: string) {
  const row = (role_key: string, asset: string, fragment: string) => ({
    sc, scname: '车站 · ' + fragment, role_key, asset, scenes: [], props: [], state: '无', fit: asset,
  })
  return {
    roles: cast, rows: [row('a', '林岚（便装）', '到站'), row('a', '林岚（制服）', '离开'), row('b', '周叔', '到站'), row('c', '队长', '离开')],
    assets: { 人物资产: ['林岚（便装）', '林岚（制服）', '周叔', '队长'].map(name => [name, sc, name + '提示词']), 场景资产: [], 道具资产: [] },
    scene_index: [{ sc, scname: '车站', fragments: ['到站', '离开'] }], source_check: { [sc]: [{ quote }] },
    meta: { title: '列车', character_relations: [{ from: 'a', to: 'b', label, sceneId: sc, quote }] },
  }
}
describe('人物关系图', () => {
  it('keeps one node per role across looks and separates same scene, same fragment and sourced relationship', () => {
    const raw = segment('01', '教练', '林岚向周教练招手。')
    const library = importDramaMasterTable(raw)
    for (const graph of [buildCharacterGraph(raw, library), buildCharacterGraph(undefined, library)]) {
      expect(graph.roles.size).toBe(3)
      expect(graph.assetsByRole.get('a')).toHaveLength(2)
      const semantic = projectCharacterGraph(graph, 'relations', '')
      expect(semantic.edges).toHaveLength(1)
      expect(semantic.edges[0].evidence[0].quote).toBe(raw.meta.character_relations[0].quote)
      expect(projectCharacterGraph(graph, 'scene', '').edges).toHaveLength(3)
      const fragments = projectCharacterGraph(graph, 'fragment', '')
      expect(fragments.edges).toHaveLength(2)
      expect(fragments.edges.find(e => e.from === 'b' && e.to === 'c')).toBeUndefined()
      expect(projectCharacterGraph(graph, 'scene', '02').roles).toHaveLength(0)
      expect(projectCharacterGraph(graph, 'scene', '', 'c').edges).toHaveLength(2)
      const layout = layoutCharacters(semantic, new Map([['a', { x: 110, y: 120 }]]))
      expect(layout.points.get('a')).toMatchObject({ x: 110, y: 120 })
      expect([...layout.points.values()].every(p => Number.isFinite(p.x + p.y))).toBe(true)
    }
  })

  it('retains changing relationships per scene and rejects uncited, foreign or fabricated evidence', () => {
    const s1 = '周叔收林岚为徒。', s2 = '林岚离开球队。'
    const first = mergeBreakdownUnit(null, segment('1-1', '师徒', s1), s1, profile)
    const second = segment('1-2', '解约', s2)
    const whole = mergeBreakdownUnit(first.raw, second, s2, profile)
    const g = buildCharacterGraph(whole.raw)
    expect(g.relations.map(r => r.label)).toEqual(['师徒', '解约'])
    expect(projectCharacterGraph(g, 'relations', '1-2').edges[0].evidence.map(e => e.quote)).toEqual([s2])
    expect(buildCharacterGraph(first.raw).relations).toHaveLength(1)
    const relation = second.meta.character_relations[0]
    for (const bad of [{ from: 'unknown' }, { to: 'a' }, { sceneId: '1-1' }, { quote: '未写过的对白' }]) {
      const delta = { ...second, meta: { character_relations: [{ ...relation, ...bad }] } }
      expect(() => mergeBreakdownUnit(first.raw, delta, s2, profile)).toThrow()
    }
    expect(() => buildCharacterGraph(whole.raw, undefined, s1)).toThrow('原文中找不到')
  })

  it('can show analysis-only drafts without prompt or asset fields, including mentioned off-screen roles', () => {
    const raw = segment('01', '同队', '林岚想起队友。')
    const g = buildCharacterGraph({ ...raw, assets: undefined, rows: [raw.rows[0]] })
    expect(projectCharacterGraph(g, 'relations', '01').roles.map(r => r.key)).toEqual(['a', 'b'])
    expect(projectCharacterGraph(g, 'scene', '01').edges).toHaveLength(0)
  })
})
