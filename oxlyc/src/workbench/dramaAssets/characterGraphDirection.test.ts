import { describe, expect, it } from 'vitest'
import { isBidirectionalRelation, type CharacterRelation } from '../../../electron/shared/drama/characterRelations'
import { buildCharacterGraph, projectCharacterGraph } from './characterGraph'
import { mergeBreakdownUnit } from './originalBreakdownMerge'
import { importDramaMasterTable } from './model'

const roles = [{ key: 'LIN', name: '林岚', type: '主角' }, { key: 'ZHOU', name: '周叔', type: '配角' }]
const quote = '周叔递来票，林岚道谢。'
const handTicket: CharacterRelation = { from: 'ZHOU', to: 'LIN', label: '交票', sceneId: '01', quote }
const giveThanks = { ...handTicket, from: 'LIN', to: 'ZHOU', label: '道谢' }
const mutual: CharacterRelation = { ...handTicket, label: '多年相识', direction: 'mutual' }
function manuscript(relations: CharacterRelation[]) {
  return {
    roles, scene_index: [{ sc: '01', scname: '车站', fragments: ['站台'] }], source_check: { '01': [{ quote }] },
    rows: roles.map(({ key, name }) => ({ sc: '01', scname: '车站 · 站台', role_key: key, asset: name, scenes: [], props: [], state: '无', fit: name })),
    assets: { 人物资产: roles.map(({ name }) => [name, '01', name + '提示词']), 场景资产: [], 道具资产: [] },
    meta: { title: '车站', character_relations: relations },
  }
}

describe('人物关系的方向', () => {
  it('recognizes explicit direction and only unmistakable reciprocal labels in old manuscripts', () => {
    for (const label of ['兄弟', '闺蜜（从小一起长大）', '闺蜜兼同事', '未婚夫妻关系，尚未公开', '彼此信任']) {
      expect(isBidirectionalRelation({ label })).toBe(true)
    }
    for (const label of ['交票', '暗恋', '未婚夫', '兄弟的朋友', '质问同事']) {
      expect(isBidirectionalRelation({ label })).toBe(false)
    }
    expect(isBidirectionalRelation({ label: '闺蜜', direction: 'directed' })).toBe(false)
    expect(isBidirectionalRelation(mutual)).toBe(true)
  })

  it('keeps the original actor, joins reciprocal evidence, and places opposite actions in distinct lanes', () => {
    const reverseMutual = { ...mutual, from: mutual.to, to: mutual.from }
    const relations = [handTicket, giveThanks, mutual, reverseMutual]
    const raw = manuscript(relations)
    const profile = { mode: 'builtin' as const, source: 'prompt-skill', fingerprint: '' }
    const merged = mergeBreakdownUnit(null, raw, quote, profile)
    const library = importDramaMasterTable(merged.raw)
    expect(library.characterRelations).toEqual(relations)
    for (const graph of [buildCharacterGraph(merged.raw), buildCharacterGraph(undefined, library),
      buildCharacterGraph(manuscript([...relations].reverse()))]) {
      const semantic = projectCharacterGraph(graph, 'relations', '01', 'ZHOU')
      expect(semantic.edges).toHaveLength(3)
      const hand = semantic.edges.find(e => e.evidence.some(r => r.label === '交票'))!
      const thanks = semantic.edges.find(e => e.evidence.some(r => r.label === '道谢'))!
      const shared = semantic.edges.find(e => e.bidirectional)!
      expect(hand).toMatchObject({ from: 'ZHOU', to: 'LIN', bidirectional: false, parallelOffset: -1 })
      expect(thanks).toMatchObject({ from: 'LIN', to: 'ZHOU', bidirectional: false, parallelOffset: -1 })
      expect(shared.parallelOffset).toBe(0)
      expect(shared.evidence).toHaveLength(2)
      for (const mode of ['scene', 'fragment'] as const) {
        expect(projectCharacterGraph(graph, mode, '01').edges).toMatchObject([{ bidirectional: true, parallelOffset: 0 }])
      }
    }
    const pair = projectCharacterGraph(buildCharacterGraph(manuscript([handTicket, giveThanks])), 'relations', '')
    expect(pair.edges.map(e => e.parallelOffset)).toEqual([-0.5, -0.5])
    expect(projectCharacterGraph(buildCharacterGraph(manuscript([handTicket])), 'relations', '').edges[0].parallelOffset).toBe(0)
    const invalid = manuscript([{ ...handTicket, direction: 'unknown' as CharacterRelation['direction'] }])
    expect(() => buildCharacterGraph(invalid)).toThrow('direction')
  })
})
