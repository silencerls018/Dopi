import { describe, expect, it } from 'vitest'
import { assetAsChoice, choiceAsAsset, initialMediaKind, mediaKinds, pickerScopes, referenceFamilies, type ReferenceChoice } from './referencePickerModel'

function choice(key: string, fields: Partial<ReferenceChoice> = {}): ReferenceChoice {
  return { key, group: 'canvas', url: '/' + key + '.png', label: '同名', assetKind: 'image', ...fields }
}

describe('素材选择器的共享列表', () => {
  const main = choice('main', { timestamp: 1, versionGroup: 'node', semanticTag: 'scene' })
  const history = choice('previous', { timestamp: 5, versionGroup: 'node', isHistoricalResult: true })
  const project = choice('project', { timestamp: 3, group: 'library' })
  const undated = choice('undated')
  const items = [undated, project, history, main]
  it('按最新产出排列组，切回旧主图仍用主图作封面，同名不同文件和未知日期都可选', () => {
    const newest = referenceFamilies(items, 'all', 'newest', 'image')
    expect(newest.rows.map(row => row.cover)).toEqual([main, project, undated])
    expect(newest.rows[0].versions).toEqual([history, main])
    expect(referenceFamilies(items, 'all', 'oldest', 'image').rows.map(r => r.cover)).toEqual([project, main, undated])
    expect(referenceFamilies([choice('a', { label: '图10' }), choice('b', { label: '图2' })], 'all', 'name', 'image')
      .rows.map(r => r.cover.key)).toEqual(['b', 'a'])
  })
  it('同一节点的图、视频各自分组，按来源和具体分类过滤', () => {
    expect(mediaKinds).toEqual(['image', 'video', 'audio'])
    expect(pickerScopes).toEqual(['quick', 'current', 'canvas', 'project', 'all'])
    const mixed = [...items, choice('video', { versionGroup: 'node', assetKind: 'video' }),
      choice('song', { group: 'library', assetKind: 'audio', audioTag: 'music' })]
    expect(referenceFamilies(mixed, 'all', 'newest', 'image').counts).toEqual({ image: 3, video: 1, audio: 1 })
    expect(referenceFamilies(mixed, 'canvas', 'newest', 'image', 'scene').rows.map(r => r.cover)).toEqual([main])
    expect(referenceFamilies(mixed, 'project', 'newest', 'image', 'otherImage').rows.map(r => r.cover)).toEqual([project])
    expect(referenceFamilies(mixed, 'project', 'newest', 'audio', 'music').rows[0].cover.key).toBe('song')
    expect(referenceFamilies(mixed, 'all', 'newest', 'audio', 'otherAudio').rows).toHaveLength(0)
  })
  it('当前引用按已有编号展示，不合并同节点的两个版本，保留画布来源', () => {
    const numbered: ReferenceChoice[] = [history, main].map((item, i) =>
      ({ ...item, group: 'current', index: 1 - i, originSource: 'canvas' }))
    expect(referenceFamilies([...numbered, project], 'current', 'newest', 'image')
      .rows.map(r => r.cover.key)).toEqual(['main', 'previous'])
    expect(referenceFamilies(numbered, 'canvas', 'newest', 'image').rows).toHaveLength(1)
  })
  it('两种入口转换素材时保留选中的历史结果身份', () => {
    const asset = choiceAsAsset({ ...history, ownerResultId: 'r1', sourceNodeId: 'node' }, 'test')
    expect(asset.origin).toEqual({ source: 'canvas', nodeId: 'node', resultId: 'r1' })
    expect(assetAsChoice(asset)).toMatchObject({ sourceNodeId: 'node', ownerResultId: 'r1',
      isHistoricalResult: true, url: history.url, versionGroup: 'node' })
  })
  it('@ 优先连线、再手动引用，再画布和项目，同一节点的两个已引用版本可以分别插入', () => {
    const linked: ReferenceChoice = { ...main, group: 'current', index: 3, linked: true }
    const manual: ReferenceChoice = { ...history, group: 'current', index: 0 }
    const second = choice('second', { group: 'current', linked: true, index: 1 })
    const choices = [project, manual, linked, second, undated]
    expect(referenceFamilies(choices, 'quick', 'newest', 'image', 'all', true).rows.map(r => r.cover))
      .toEqual([second, linked, manual, undated, project])
    expect(referenceFamilies(choices, 'current', 'newest', 'image').rows.map(r => r.cover))
      .toEqual([manual, second, linked])
    expect(referenceFamilies(choices, 'quick', 'newest', 'image').rows.map(r => r.cover)).toEqual([undated, project])
  })
  it('根据入口决定初始媒体类型，优先显示已连线的音频或可添加的画布图片', () => {
    const choices = [project, main, choice('a', { group: 'current', assetKind: 'audio', linked: true })]
    expect(initialMediaKind(choices, mediaKinds, true)).toBe('audio')
    expect(initialMediaKind(choices, mediaKinds, false)).toBe('image')
    expect(initialMediaKind(choices, ['image'], true)).toBe('image')
  })
  it('推荐中只用最近的项目文件补足两行，全部页可浏览完整目录', () => {
    const choices = Array.from({ length: 20 }, (_, i) => choice('file' + i, { group: 'library', timestamp: i }))
    const quick = referenceFamilies([...choices, main], 'quick', 'newest', 'image')
    expect(quick.rows.map(r => r.cover.key)).toEqual(['main', 'file19', 'file18', 'file17', 'file16', 'file15', 'file14', 'file13'])
    expect(quick.counts.image).toBe(8)
    expect(referenceFamilies([...choices, main], 'all', 'newest', 'image').rows).toHaveLength(21)
  })
})
