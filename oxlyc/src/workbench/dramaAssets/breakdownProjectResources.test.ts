import { describe, expect, it } from 'vitest'
import { buildBreakdownProjectResources } from './breakdownProjectResources'

describe('project material for individual breakdown units', () => {
  it('omits empty lookups and keeps all matching identities, references and edits in bounded topic files', () => {
    expect(buildBreakdownProjectResources(null, '{"cards":[],"identityRules":[]}')).toEqual({ resources: {}, hint: '' })
    const prompt = '保留手工修改。'.repeat(7000)
    const cards = Array.from({ length: 1500 }, (_, i) => ({ category: 'prop', name: '手表' + i, selectedReference: '手表.png' }))
    const character = { category: 'character', name: '林岚', confirmedPrompt: prompt }
    const rules = [{ kind: 'separate', sourceId: '手表1', targetId: '手表2' }]
    const { resources, hint } = buildBreakdownProjectResources({
      meta: { title: '钟楼', style: '水彩' }, canon: { axis: '北门' },
      roles: [{ key: 'lin', name: '林岚', type: '主角', reference_image: '本人.png' }],
      // Legacy projects can derive the scene index and the look's owner from rows.
      rows: [{ sc: '01', scname: '钟楼 · 清晨', asset: '林岚雨衣', role_key: 'lin' }],
      assets: { 人物资产: [['林岚雨衣', '01', '']], 道具资产: [['手表', '01', '']] },
      asset_versions: { 人物资产: { 林岚雨衣: { family: '林岚', variant: '雨衣' } } },
      look_edits: { 林岚雨衣: { source_asset: '林岚基础造型' } },
    }, JSON.stringify({ cards: [...cards, character], identityRules: rules }))
    expect(hint).toContain('底图')
    expect(hint).not.toContain('林岚')
    expect(Object.keys(resources).length).toBeLessThanOrEqual(11)
    expect(JSON.parse(resources['project/overview.json'])).toEqual({ title: '钟楼', style: '水彩' })
    expect(JSON.parse(resources['project/canon.json'])).toEqual({ axis: '北门' })
    expect(JSON.parse(resources['project/scene-ids.json'])).toEqual(['01'])
    expect(JSON.parse(resources['project/roles.json']).rows).toEqual([['lin', '林岚', '主角', '本人.png']])
    expect(JSON.parse(resources['project/assets-character.json']).rows).toEqual([['林岚雨衣', 'lin', '林岚', '雨衣', '林岚基础造型']])
    expect(JSON.parse(resources['project/assets-prop.json']).rows).toEqual([['手表', '', '', '']])
    expect(JSON.parse(resources['project/continuity-character.json'])).toEqual([character])
    expect(JSON.parse(resources['project/continuity-prop.json'])).toEqual(cards)
    expect(JSON.parse(resources['project/identity-rules.json'])).toEqual(rules)
  })

  it.each([' 保留既有手写备注\n', '{"cards":[],"identityRules":[],"newField":1}', '{"cards":[{"category":"sound"}],"identityRules":[]}'])(
    'preserves every character in unstructured and unrecognized checkpoint notes', continuity => {
      expect(buildBreakdownProjectResources(null, continuity).resources).toEqual({ 'project/continuity.txt': continuity })
    })
})
