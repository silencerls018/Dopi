import { describe, expect, it } from 'vitest'
import type { LibraryDocument } from './librarySession'
import type { DramaAsset, DramaUsage } from './model'
import { buildCharacterGroups, buildCharacterLooks } from './characterLooks'
import { groupProjectGenerationScope } from './ProjectGenerationScope'

function look(id: string, role: string, scenes: string[], extra: Partial<DramaAsset> = {}): DramaAsset {
  return { id, category: 'character', canonicalName: id, name: id, sourceName: id, prompt: '', sourcePrompt: '', subject: '林岚',
    subjectId: role ? 'role:' + role : '', variant: id, scope: '', isLead: false, states: [], dependencies: [], archived: false,
    usages: scenes.map(sceneId => ({ sceneId, sceneName: '', roleKey: role, roleName: '林岚', fragment: '', fit: '', state: '' })), ...extra }
}
function library(assets: DramaAsset[], sceneIds: string[], raw: Record<string, unknown> = {}): LibraryDocument {
  return { version: 1, library: { version: 1, title: '剧', assets, scenes: sceneIds.map(id => ({ id, name: '', fragments: [] })),
    cast: [{ key: 'hero', name: '林岚 / 阿岚', type: '主角' }] }, generation: {}, layout: {},
    skillSource: { skillId: '', version: '', sha256: '', promptSource: '', raw, script: '', sourceChecked: false, html: '' } }
}
describe('character looks by episode and original scene evidence', () => {
  it('核对清单按身份归组并保留造型、场次和状态，不把同名人物当作已指定的角色原型', () => {
    const base = look('风衣', 'first', ['01', '02'], { states: [{ label: '有｜淋湿', scenes: ['02'] }] })
    base.usages[1].state = '淋湿'
    const suit = look('礼服', 'first', ['03'], { dependencies: [{ sourceId: base.id, sourceName: base.name, editPrompt: '礼服' }] })
    const guest = look('同名来客', 'second', ['02'])
    const casual = look('便装', 'first', ['04'], { dependencies: [{ sourceId: guest.id, sourceName: guest.name, editPrompt: '' }] })
    const prop = look('伞', '', [], { category: 'prop' })
    const doc = library([base, suit, guest, casual, prop], ['01', '02', '03', '04'])
    doc.library.cast = ['first', 'second'].map(key => ({ key, name: '雨', type: '' }))
    const ids = doc.library.assets.map(asset => asset.id)
    const groups = groupProjectGenerationScope(doc, buildCharacterGroups(doc, []), ids, {}, {})
    expect(groups.map(group => [group.title, group.rows.length])).toEqual([['雨', 3], ['雨', 1], ['道具', 1]])
    expect(groups[0].rows.map(row => [row.title, row.checkPortrait])).toEqual([['风衣', true], ['礼服', false], ['便装', true]])
    expect(groups[0].rows[0]).toMatchObject({ scenes: ['01', '02'], states: ['淋湿'] })
    const emptyCast = library([prop], [])
    expect(groupProjectGenerationScope(emptyCast, [], [prop.id], {}, {}).map(group => group.key)).toEqual(['prop'])
  })
  it('indexes every active character look once and distinguishes identities even when the display name matches', () => {
    const coat = look('外套', 'hero', ['02'])
    const uniform = look('球衣', 'hero', ['01'])
    const guest = look('访客球衣', 'guest', ['01'])
    const archived = look('旧版', 'old', ['01'], { archived: true })
    const prop = look('球衣道具', '', ['01'], { category: 'prop' })
    const doc = library([coat, archived, guest, prop, uniform], ['01', '02'])
    doc.library.cast = ['hero', 'guest'].map(key => ({ key, name: '林岚', type: '' }))
    doc.library.identityRules = [{ kind: 'separate', sourceId: coat.id, targetId: uniform.id }]
    const groups = buildCharacterGroups(doc, [])
    expect(groups.map(g => [g.key, g.name, g.looks.map(l => l.asset.id)])).toEqual([
      ['role:hero', '林岚', ['球衣', '外套']], ['role:guest', '林岚', ['访客球衣']],
    ])
    expect(groups[0].looks).toEqual(buildCharacterLooks(doc, coat, []).looks)
  })

  it('counts a merged look once using the retained role, and resolves older partial cast evidence', () => {
    const old = look('归档外套', 'alias', ['01'], { archived: true })
    const retained = look('现用外套', 'hero', ['01'])
    const recovered = look('训练服', '', [])
    const doc = library([old, retained, recovered], ['01', '02'], { dopi_partial_source_check: {
      '02': [{ cast: { hero: '训练服' } }],
    } })
    doc.library.identityRules = [{ kind: 'merge', sourceId: old.id, targetId: retained.id }]
    const groups = buildCharacterGroups(doc, [])
    expect(groups.map(g => [g.key, g.name, g.looks.map(l => l.asset.id)])).toEqual([
      ['role:hero', '林岚 / 阿岚', ['现用外套', '训练服']],
    ])
    expect(buildCharacterLooks(doc, old, []).looks).toEqual(groups[0].looks)
  })

  it('uses episode/scene identifiers, groups and naturally sorts uses, preserves clickable IDs and full cast name', () => {
    const coat = look('外套', 'hero', ['2-10', '1-03', '2-02', '2-02'])
    const uniform = look('球衣', 'hero', ['1-01'])
    const other = look('同名演员', 'guest', ['1-03'])
    const old = look('旧卡', 'hero', ['2-02'], { archived: true })
    const doc = library([coat, other, uniform, old], ['2-10', '1-03', '2-02', '1-01'])
    const result = buildCharacterLooks(doc, coat, [])
    expect(result.name).toBe('林岚 / 阿岚')
    expect(result.looks.map(l => l.asset.id)).toEqual(['球衣', '外套'])
    expect(result.looks[1].episodes).toEqual([
      { episode: '1', scenes: [{ id: '1-03', label: '03' }] },
      { episode: '2', scenes: [{ id: '2-02', label: '02' }, { id: '2-10', label: '10' }] },
    ])
  })

  it('uses only a bound canvas to qualify a bare scene, retaining zero padding; unrelated season or shot labels stay bare', () => {
    const asset = look('一套', 'hero', ['01', '02', '03', '04'])
    const doc = library([asset], ['01', '02', '03', '04'])
    doc.sceneCanvases = { '01': 'a', '02': 'b', '04': 'd' }
    const canvases = [{ id: 'a', name: '1-1' }, { id: 'b', name: '第二集 第02场' }, { id: 'other', name: '1-3' }, { id: 'd', name: '第1季 1-4' }]
    expect(buildCharacterLooks(doc, asset, canvases).looks[0].episodes).toEqual([
      { episode: '1', scenes: [{ id: '01', label: '01' }] }, { episode: '2', scenes: [{ id: '02', label: '02' }] },
      { episode: null, scenes: [{ id: '03', label: '03' }, { id: '04', label: '04' }] },
    ])
  })

  it('respects a film with no episode division even when its work canvases are named 1-1 and 1-15', () => {
    const asset = look('五年前·球衣', 'hero', ['15', '01'])
    const doc = library([asset], ['01', '15'], { meta: { episode_label: '全剧 20 场 · 无集数划分' } })
    doc.sceneCanvases = { '01': 'a', '15': 'b' }
    expect(buildCharacterLooks(doc, asset, [{ id: 'a', name: '1-1' }, { id: 'b', name: '1-15' }]).looks[0].episodes)
      .toEqual([{ episode: null, scenes: [{ id: '01', label: '01' }, { id: '15', label: '15' }] }])
  })

  it('uses explicit per-scene episode metadata, including Chinese ordinals, without extrapolating from another scene', () => {
    const asset = look('职装', 'hero', ['01', '02'])
    const doc = library([asset], ['01', '02'], { scene_index: [{ sc: '01', episode_label: '第十二集' }] })
    expect(buildCharacterLooks(doc, asset, []).looks[0].episodes.map(e => e.episode)).toEqual(['12', null])
  })

  it('recovers missing uses from exact role/asset evidence in an older draft, excluding unregistered scenes', () => {
    const asset = look('外套', '', [])
    const sister = look('校服', 'hero', ['02'])
    const doc = library([asset, sister], ['01', '02'], { source_check: {
      '01': [{ cast: { hero: '外套' } }], 'unregistered': [{ cast: { hero: '外套' } }],
    } })
    expect(buildCharacterLooks(doc, asset, []).looks.map(l => [l.asset.id, l.episodes[0].scenes.map(s => s.id)]))
      .toEqual([['外套', ['01']], ['校服', ['02']]])
  })

  it('honors a split, does not replay split scenes from raw rows, and never joins two people through a shared appearance', () => {
    const first = look('原造型', 'hero', [])
    const split = look('手改独立造型', '', ['01'])
    const ambiguous = look('合影', '', [], { usages: ['hero', 'guest'].map(roleKey => ({ sceneId: '02', roleKey } as DramaUsage)) })
    const guest = look('路人', 'guest', ['02'])
    const doc = library([first, split, ambiguous, guest], ['01', '02'], { rows: [{ sc: '01', asset: '原造型', role_key: 'hero' }] })
    doc.library.identityRules = [{ kind: 'split', sourceId: first.id, targetId: split.id, name: split.name, editPrompt: '', uses: [] }]
    const result = buildCharacterLooks(doc, first, [])
    expect(result.looks.map(l => l.asset.id)).toEqual([split.id, first.id])
    expect(result.looks[1].episodes).toEqual([])
    expect(buildCharacterLooks(doc, ambiguous, []).looks.map(l => l.asset.id)).toEqual([ambiguous.id])
  })
})
