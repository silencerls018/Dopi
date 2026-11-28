import { describe, expect, it } from 'vitest'
import { buildSceneVariantGroups } from './sceneVariants'
import type { DramaAsset, DramaUsage } from './model'

const site = '幻焰堡北院'
function card(id: string, variant: string, prompt: string, scenes: string[] = []): DramaAsset {
  const name = site + id
  return { id, subject: site, subjectId: 'scene:' + site, name, variant, canonicalName: site + '（' + variant + '）',
    sourceName: name, prompt, sourcePrompt: prompt, category: 'scene', archived: false, isLead: false,
    scope: '', states: [], dependencies: [], usages: scenes.map(sceneId => ({ sceneId } as DramaUsage)) }
}

describe('scene version comparisons', () => {
  it('shows exact physical changes before lighting and omits the repeated card template and translation', () => {
    const first = card('12', '近午夜', '场景参考图。草丛中三角形石板半露；冷红月光，无人物，无文字与水印。 English: A view of a courtyard in moonlight.', ['12'])
    const middle = card('19', '午后', '场景参考图。草丛被拨开露出三角形石板与下沉花岗岩台阶，阳光照在入口边缘；无人物，无文字与水印。', ['19'])
    const last = card('27', '夜', '场景参考图。三角石板已合拢，月光落在铺石与荒草上；无人物，无文字与水印。', ['27'])
    const [group] = buildSceneVariantGroups([last, first, middle])
    expect(group.name).toBe(site)
    expect(group.versions.map(v => v.evidence.map(e => e.text))).toEqual([
      ['草丛中三角形石板半露', '冷红月光'], ['草丛被拨开露出三角形石板与下沉花岗岩台阶', '阳光照在入口边缘'],
      ['三角石板已合拢', '月光落在铺石与荒草上'],
    ])
    for (const version of group.versions) {
      expect(version.evidence.map(e => e.kind)).toEqual(['布景', '光线'])
      for (const item of version.evidence) expect(version.asset.prompt).toContain(item.text)
    }
  })

  it('uses current manual text, preserves quoted punctuation and parameters, and keeps user-renamed cards', () => {
    const a = card('1', 'Evening', 'The wooden gate stands open beside “Lyon, A.” --ar 16:9', ['1'])
    const b = card('2', 'Night', 'The wooden gate is shut beneath moonlight.', ['2'])
    a.sourcePrompt = 'The wooden gate is shut.'
    a.name = 'My working version'
    const [group] = buildSceneVariantGroups([a, b])
    expect(group.versions[0]).toMatchObject({ label: 'My working version', evidence: [{ kind: '布景', text: a.prompt }] })
    expect(group.versions[1].evidence).toEqual([{ kind: '布景', text: 'The wooden gate is shut beneath moonlight' }])
  })

  it('only compares related subjects using actual scene associations and the supplied script order', () => {
    const a = card('05', '深夜', '', ['05'])
    const b = card('09', '上午', '', ['09', '14', '09'])
    const unrelated = { ...a, id: 'other', subjectId: 'scene:另一座北院' }
    const hidden = { ...a, id: 'old', archived: true }
    const prop = { ...a, id: 'prop', category: 'prop' as const }
    a.variant = ''
    const [group, ...others] = buildSceneVariantGroups([a, unrelated, prop, hidden, b],
      ['14', '09', '05'].map(id => ({ id, name: id, fragments: [] })))
    expect(others).toEqual([])
    expect(group.versions.map(v => [v.asset.id, v.label, v.sceneIds, v.evidence])).toEqual([
      ['09', '上午', ['14', '09'], []], ['05', '深夜', ['05'], []],
    ])
    expect(b.usages.map(u => u.sceneId)).toEqual(['09', '14', '09'])
    a.canonicalName = '北院晨景'
    expect(buildSceneVariantGroups([a, b])[0].versions[0].label).toBe('北院晨景')
  })

  it('keeps generic templates, untranslated names, negative prompts, signs and parameters out of evidence', () => {
    const a = card('1', '上午', '场景参考图。相同的烛光，牌上写着“露出石板”。\n负向提示词：打开大门，正午阳光。')
    const b = card('2', '深夜', 'Cinematic scene reference. Candlelight, a sign reading "a closed slab". --no open door, moonlight')
    expect(buildSceneVariantGroups([a, b])[0].versions.map(v => v.evidence)).toEqual([[], []])
    a.prompt = '白色背景。\nA white background.'
    b.prompt = 'A closed slab. Moonlight.'
    expect(buildSceneVariantGroups([a, b])[0].versions.map(v => v.evidence)).toEqual([[], []])
  })

  it('only presents a shared subject with a contrasting state and suppresses shared lighting', () => {
    const a = card('1', '甲', '窗已关上。桌上摊开薄册。清冷晨光安静地照进屋内。')
    const b = card('2', '乙', '木门敞开。暖色晨光落在木纹上。')
    expect(buildSceneVariantGroups([a, b])[0].versions.map(v => v.evidence)).toEqual([[], []])
  })

  it.each<[string, string, string[], string[]]>([
    ['红色幕布垂下，天气：小雨。', '红色幕布揭开，天气：大雪。', ['红色幕布垂下', '天气：小雨'], ['红色幕布揭开', '天气：大雪']],
    ['桌上摆满餐盘。站厅里挤满乘客。', '桌面空空。站厅空无一人。', ['桌上摆满餐盘', '站厅里挤满乘客'], ['桌面空空', '站厅空无一人']],
    ['粗陶水罐完好。', '粗陶水罐已经破碎。', ['粗陶水罐完好'], ['粗陶水罐已经破碎']],
    ['The porcelain mask is intact.', 'The porcelain mask is shattered.', ['The porcelain mask is intact'], ['The porcelain mask is shattered']],
  ])('compares physical and atmospheric states in other locations', (day, night, first, second) => {
    const groups = buildSceneVariantGroups([card('a', '甲', day), card('b', '乙', night)])
    expect(groups[0].versions.map(v => v.evidence.map(e => e.text))).toEqual([first, second])
    if (day.includes('小雨')) expect(groups[0].versions[0].evidence[1].kind).toBe('天气')
    if (day.includes('乘客')) expect(groups[0].versions[0].evidence[1].kind).toBe('人流')
  })

  it('quotes the two dining-room arrangements actually described and leaves the adjacent list separate', () => {
    const early = card('08', '清晨', '长木桌收拾整齐，杯盘与面包屑，晨光从高窗斜入。')
    const late = card('17', '午后', '桌上只剩一块硬面包跟，空杯与木盘，长凳推开。')
    expect(buildSceneVariantGroups([early, late])[0].versions.map(v => v.evidence)).toEqual([
      [{ kind: '布景', text: '长木桌收拾整齐' }], [{ kind: '布景', text: '桌上只剩一块硬面包跟' }],
    ])
  })

  it('avoids attributing a predicate to a nearby object and ignores unrelated objects with different conditions', () => {
    const a = card('a', '甲', '门旁的粗陶水罐已破碎。浓雾笼罩站台。')
    const b = card('b', '乙', '门边的彩色玻璃完好。站台隐在浓雾中。')
    expect(buildSceneVariantGroups([a, b])[0].versions.map(v => v.evidence)).toEqual([[], []])
  })
})
