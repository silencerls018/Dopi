import { describe, expect, it } from 'vitest'
import { assetNeedsWriting, importDramaMasterTable } from './model'

function catalog(...names: string[]) {
  return names.map(name => [name, '', name + ' 的完整提示词'])
}

function appearance(role_key: string, sc: string, scname: string, asset: string, scenes: string[], props: string[]) {
  return { role_key, sc, scname, asset, scenes, props, fit: asset, state: '无' }
}

// The two skill examples use both indexed scenes and legacy records grouped by role.
function lastBus() {
  const rain = '林岚（灰色雨衣）'
  const wet = '林岚（湿发湿袖）'
  const shirt = '林岚（米白色针织衫）'
  const uniform = '周叔（站务制服）'
  const room = '候车室（夜）'
  const platform = '露天站台（雨夜）'
  const hall = '公寓玄关（晨）'
  const ticket = '缺角红车票'
  const clock = '候车室圆钟'
  return {
    meta: { title: '《末班车》' },
    assets: { 人物资产: catalog(rain, wet, uniform, shirt), 场景资产: catalog(room, platform, hall), 道具资产: catalog(ticket, clock) },
    roles: [{ key: 'LIN', name: '林岚', type: '主角' }, { key: 'ZHOU', name: '周叔', type: '配角' }],
    scene_index: [
      { sc: '01', scname: '交票' }, { sc: '02', scname: '赶车' },
      { sc: '03', scname: '末班车之后', scenes: [room], props: [clock] }, { sc: '04', scname: '次晨出门' },
    ],
    rows: [
      appearance('LIN', '01', '交票', rain, [room], [ticket]), appearance('ZHOU', '01', '交票', uniform, [room], [ticket]),
      appearance('LIN', '02', '赶车 · 进站', wet, [platform], [ticket]), appearance('LIN', '02', '赶车 · 哨响后', wet, [platform], []),
      appearance('ZHOU', '02', '赶车 · 哨响后', uniform, [platform], []), appearance('LIN', '04', '次晨出门', shirt, [hall], []),
    ],
    look_edits: { [wet]: { source_asset: rain, changes: '打湿额发与左袖' }, [shirt]: { source_asset: rain, changes: '换成针织衫和长裤' } },
  }
}

describe('drama master table import', () => {
  it('reads inventory changes when edit_prompt is blank, without relaxing full table validation', () => {
    const data = lastBus()
    const wet = '林岚（湿发湿袖）'
    const load = (edit_prompt: string, changes: string | string[], analysis = true) =>
      importDramaMasterTable({ ...data, look_edits: { ...data.look_edits, [wet]: {
        source_asset: '林岚（灰色雨衣）', edit_prompt, changes,
      } } }, undefined, analysis).assets.find(a => a.canonicalName === wet)!
    expect(() => load('', '打湿额发', false)).toThrow('.edit_prompt')
    data.assets.人物资产[1][2] = '原有定妆词'
    expect(load('', '打湿额发').prompt).toBe('原有定妆词')
    data.assets.人物资产[1][2] = ''
    const draft = load('  ', '有｜打湿额发')
    expect(draft).toMatchObject({ prompt: '', sourcePrompt: '', dependencies: [{ editPrompt: '打湿额发' }] })
    expect(assetNeedsWriting(draft)).toBe(true)
    expect(load('保留完整编辑指令', '打湿额发').dependencies[0].editPrompt).toBe('保留完整编辑指令')
    expect(load('', ['无', '同上', ' ', '待确认']).dependencies[0].editPrompt).toBe('')
  })

  it('imports four indexed scenes, nine production assets, shared references and an empty shot from 末班车', () => {
    const d = importDramaMasterTable(JSON.stringify(lastBus()))
    expect(d.scenes).toHaveLength(4)
    expect(d.assets).toHaveLength(9)
    const people = d.assets.filter(a => a.category === 'character')
    expect(people.map(a => a.name)).toEqual(['林岚01', '林岚02', '周叔', '林岚04'])
    const rain = people[0]
    expect(rain.isLead).toBe(true)
    expect(people.flatMap(a => a.dependencies.map(dep => dep.sourceId))).toEqual([rain.id, rain.id])
    expect(d.assets.filter(a => a.usages.some(u => u.sceneId === '03')).map(a => a.canonicalName)).toEqual(['候车室（夜）', '候车室圆钟'])
    expect(d.assets.find(a => a.name === '缺角红车票')!.usages.map(u => [u.roleKey, u.sceneId, u.fragment])).toEqual([
      ['LIN', '01', ''], ['ZHOU', '01', ''], ['LIN', '02', '进站'],
    ])
  })

  it('handles legacy same-scene aliases, a recurring supervisor look and prop aliases', () => {
    const first = 'ROBIN LANE / ALEX FINCH（学徒期·灰布围裙）'
    const second = 'ALEX FINCH（开馆日·展厅·蓝色工装）'
    const coach = 'JAMIE BROOK（展馆主管·巡查工装）'
    const phone = '手机（轮值通知／到馆确认／布展清单）'
    const coachScenes = ['02', '03', '04', '05', '09', '10', '12', '13', '16', '17', '18', '20']
    const d = importDramaMasterTable({
      roles: [{ key: 'D', name: 'ROBIN LANE / ALEX FINCH', type: '主角' }, { key: 'V', name: 'JAMIE BROOK', type: '配角' }],
      assets: { 人物资产: catalog(first, second, coach), 场景资产: [], 道具资产: catalog(phone) },
      canon: { prop: { 手机: phone } },
      rows: [
        ...coachScenes.toReversed().map(sc => appearance('V', sc, '训练', coach, [], [])),
        appearance('D', '01', '新展厅开门 · 清点段', first, [], []),
        appearance('D', '01', '新展厅开门 · 筹备闪回段', first, [], []),
        appearance('D', '01', '新展厅开门 · 开馆段', second, [], ['手机']),
      ],
    })
    expect(d.scenes[0].id).toBe('01')
    const [base, flash, v, p] = d.assets
    expect(base.subjectId).toBe(flash.subjectId)
    expect(base.name).toBe('ROBIN LANE / ALEX FINCH01（学徒期·灰布围裙）')
    expect(flash.name).toBe('ROBIN LANE / ALEX FINCH01（开馆日·展厅·蓝色工装）')
    expect(base.usages.map(u => u.fragment)).toEqual(['清点段', '筹备闪回段'])
    expect(v.name).toBe('JAMIE BROOK')
    expect(v.usages.map(u => u.sceneId)).toEqual(coachScenes)
    expect(p.canonicalName).toBe(phone)
    expect(p.usages[0].fragment).toBe('开馆段')
  })

  it('retains manual names and prompts through reorder, retirement, return and an explicit prop rename', () => {
    const data = lastBus()
    const old = importDramaMasterTable(data)
    const clock = old.assets.find(a => a.name === '候车室圆钟')!
    clock.name = '我命名的钟'
    clock.prompt = '我的改稿'
    data.assets.人物资产.reverse()
    data.assets.道具资产.pop()
    data.scene_index[2].props = []
    const next = importDramaMasterTable(data, old)
    expect(next.assets.filter(a => a.archived).map(a => a.id)).toEqual([clock.id])
    expect(next.assets.map(a => a.id).sort()).toEqual(old.assets.map(a => a.id).sort())
    data.assets.道具资产.push(['车站圆钟', '03', '新提示词'])
    data.scene_index[2].props = ['候车室圆钟']
    const restored = importDramaMasterTable({ ...data, canon: { prop: { 候车室圆钟: '车站圆钟' } } }, next)
    expect(restored.assets.find(a => a.id === clock.id)).toMatchObject({
      name: '我命名的钟', prompt: '我的改稿', sourcePrompt: '新提示词', sourceName: '车站圆钟', canonicalName: '车站圆钟', archived: false,
    })
    expect(restored.assets).toHaveLength(9)
  })

  it('keeps synthetic photo and empty-fragment usages distinct from visible characters', () => {
    const data = lastBus()
    data.assets.道具资产.push(...catalog('档案照'))
    const d = importDramaMasterTable({
      ...data,
      scene_index: data.scene_index.map(s => s.sc === '03' ? {
        ...s, fragments: ['圆钟', '照片'], props: [],
        public_fragments: [{ fragment: '圆钟', props: ['候车室圆钟'] }, { fragment: '照片', props: ['档案照'] }],
      } : s),
      prop_edits: { 档案照: { person_asset: '林岚（灰色雨衣）', edit_prompt: '将图1做成档案照' } },
    })
    const photo = d.assets.find(a => a.name === '档案照')!
    expect(photo.usages).toMatchObject([{ roleKey: '', fragment: '照片', sceneId: '03' }])
    expect(d.assets.find(a => a.id === photo.dependencies[0].sourceId)?.usages.some(u => u.sceneId === '03')).toBe(false)
  })

  it('retains an external portrait name as an explicit unbound dependency', () => {
    const data = lastBus()
    const filename = '林岚定妆.png'
    const d = importDramaMasterTable({
      ...data, roles: data.roles.map(r => ({ ...r, reference_image: r.key === 'LIN' ? filename : undefined })),
      look_edits: { '林岚（米白色针织衫）': { source_asset: filename, edit_prompt: '把图1换成针织衫' } },
    })
    expect(d.assets.find(a => a.name === '林岚04')?.dependencies).toEqual([{ sourceId: null, sourceName: filename, editPrompt: '把图1换成针织衫' }])
  })

  it('rejects dangling references, ambiguous standard names and dependency cycles before merging', () => {
    const data = lastBus()
    expect(() => importDramaMasterTable({ ...data, assets: {} })).toThrow('人物资产')
    expect(() => importDramaMasterTable({ ...data, rows: [{ ...data.rows[0], sc: 'bad' }] })).toThrow('底账')
    expect(() => importDramaMasterTable({ ...data, rows: [{ ...data.rows[0], props: ['桥'] }] })).toThrow('桥')
    expect(() => importDramaMasterTable({ ...data, assets: { ...data.assets, 道具资产: catalog('钟', '钟') } })).toThrow('标准名重复')
    expect(() => importDramaMasterTable({
      ...data, look_edits: { ...data.look_edits, '林岚（灰色雨衣）': { source_asset: '林岚（湿发湿袖）', changes: '烘干' } },
    })).toThrow('循环')
  })
})
