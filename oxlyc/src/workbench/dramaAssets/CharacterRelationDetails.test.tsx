import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CharacterRelation } from '../../../electron/shared/drama/characterRelations'
import { CharacterRelationDetails } from './CharacterRelationDetails'
import { buildCharacterGraph, type GraphMode } from './characterGraph'
import { focusedRelations } from './characterRelationIndex'

const cast = [
  { key: 'A', name: '林晓', type: '主角' },
  { key: 'B', name: '顾明', type: '配角' },
]
const relations: CharacterRelation[] = [
  { from: 'B', to: 'A', sceneId: '1-1', label: '招手', quote: '顾明朝林晓招手。', direction: 'directed' },
  { from: 'A', to: 'B', sceneId: '1-1', label: '点头', quote: '林晓点了点头。' },
  { from: 'A', to: 'B', sceneId: '1-2', label: '同事', quote: '我们是同事。', direction: 'mutual' },
  { from: 'B', to: 'A', sceneId: '1-3', label: '交书', quote: '顾明递来一本书。' },
  { from: 'A', to: 'B', sceneId: '1-4', label: '道别', quote: '林晓挥手告别。' },
]
const graph = buildCharacterGraph({
  roles: cast,
  scene_index: ['1-1', '1-2', '1-3', '1-4'].map(sc => ({ sc, scname: '车站' })),
  rows: cast.map(role => ({ role_key: role.key, sc: '1-1', scname: '车站 · 月台相遇' })),
  meta: { character_relations: relations },
  source_check: Object.fromEntries(relations.map(r => [r.sceneId, relations.filter(other => other.sceneId === r.sceneId)])),
})

function render(mode: GraphMode, scene: string, onScene?: (id: string) => void) {
  const [pair] = focusedRelations(graph, mode, scene, 'A')
  return renderToStaticMarkup(<CharacterRelationDetails graph={graph} focus="A" pair={pair}
    mode={mode} scene={scene} onScene={onScene} />)
}

describe('人物关系详情', () => {
  it('shows excerpts for a long relationship without opening a long list on arrival', () => {
    const html = render('relations', '')
    expect(html).toContain('林晓 · 顾明')
    expect(html).toContain('4 场 · 5 条依据')
    expect(html).toContain('全部 5 条')
    expect(html).toContain('顾明朝林晓招手。')
    expect(html).toContain('我们是同事。')
    expect(html).toContain('林晓挥手告别。')
    expect(html).not.toContain('顾明递来一本书。')
    expect(html).not.toContain('查看场次')
  })

  it('quotes a shared paragraph only once in the preview and keeps all actions for expansion', () => {
    const [pair] = focusedRelations(graph, 'relations', '', 'A')
    const evidence = Array.from({ length: 4 }, (_, i) => ({ ...pair.evidence[0], label: '动作' + i }))
    const html = renderToStaticMarkup(<CharacterRelationDetails graph={graph} focus="A"
      pair={{ ...pair, evidence, scenes: [evidence[0].sceneId] }} mode="relations" scene="" />)
    expect(html.match(/<blockquote>/g)).toHaveLength(1)
    expect(html).toContain('全部 4 条')
  })

  it('retains opposite directions, mutual relationships and optional scene navigation', () => {
    const html = render('relations', '1-1', () => {})
    expect(html).toContain('顾明 → 林晓')
    expect(html).toContain('林晓 → 顾明')
    expect(html).toContain('查看场次 1-1 · 车站')
    expect(html).not.toContain('我们是同事。')
    expect(render('relations', '1-2')).toContain('林晓 ↔ 顾明')
  })

  it('distinguishes fragments from co-appearance and never labels them as plot evidence', () => {
    const html = render('fragment', '')
    expect(html).toContain('同片段出现 · 1 段')
    expect(html).toContain('月台相遇')
    expect(html).not.toContain('顾明朝林晓招手。')
    expect(render('scene', '')).not.toContain('月台相遇')
    expect(render('scene', '1-4')).toContain('本场未登记该人物出场')
  })

  it('can inspect appearances and looks even if the role has no direct links', () => {
    const alone = buildCharacterGraph({
      roles: cast,
      scene_index: [{ sc: '3-1', scname: '庭院' }],
      rows: [{ role_key: 'A', sc: '3-1', scname: '庭院 · 推门' }],
    })
    alone.assetsByRole.set('B', [{
      id: 'b-coat', name: '顾明 · 风衣', sceneIds: new Set(), inLibrary: false,
      hasFinal: false, status: 'idle', statusLabel: '待生成',
    }])
    const inspect = (focus: string) => renderToStaticMarkup(
      <CharacterRelationDetails graph={alone} focus={focus} mode="relations" scene="" />,
    )
    expect(inspect('A')).toContain('3-1 · 庭院')
    expect(inspect('A')).toContain('推门')
    expect(inspect('B')).toContain('顾明 · 风衣')
    expect(inspect('B')).toContain('造型待入库')
  })
})
