import { expect, it } from 'vitest'
import { shotDiagramSectionTitle as title, upsertPromptAssetReference, videoAssetReferenceRange, videoAssetSectionHeader, videoImageReferenceRange } from './assetReferenceName'
import { sceneAnchorLocations, videoReferenceListRanges } from './drama/sceneAnchorReference'
import { videoPromptReferenceMedia } from './drama/videoCardSubmission'

const file = (key: string) => 'file:///' + key + '.png'
const pin = (key: string) => '@[asset:' + encodeURIComponent(file(key)) + ']'
const sent = (prompt: string) => videoPromptReferenceMedia(prompt).map(row => row.url)

it.each([
  ['[素材引用]', '[剧本原文]'], ['【资产引用】', '【场景与动作连续性】'], ['### 图片引用', '### 画面'],
  ['参考图像：', '镜头运动：'], ['图片参考', '对白：'], ['参考图片', '剧本原文：'], ['参考素材：', '场景与动作连续性：'],
  ['**图像引用：**', '**摄影设计**'], ['## 1. 参考图片', '## 2. 运镜'], ['一、资产引用', '二、镜头描述'],
  ['[Image References]', '[Script]'], ['## Reference Images', '## Camera'], ['**IMAGE REFS**:', 'Dialogue:'],
  ['【图片引用 / Reference Images】','声音设计：'], ['【参考图引用】','---'], ['[Visual References]','Negative prompt:'],
  ['【参考图锚定】', '[分镜要求]'],
])('treats %s as an explicit image list and stops at %s', (heading, next) => {
  for (const nl of ['\n','\r\n']) {
    const lines = ['开头', heading, pin('actor'), '', title, pin('diagram') + ' 这是人物站位参考图。', '', next, pin('script')]
    const prompt = lines.join(nl)
    const range = videoImageReferenceRange(prompt)!
    expect(range).toEqual({start: prompt.indexOf(pin('actor')) - 1, end: prompt.indexOf(next)})
    expect(prompt.slice(range.start, range.end)).toContain(title + nl + pin('diagram'))
    expect(sent(prompt)).toEqual([file('actor'),file('diagram')])
    expect(videoReferenceListRanges(prompt)).toEqual([range])
  }
})

it('reads a standalone diagram section without interpreting captions elsewhere as asset references', () => {
  const body = '对白：“【图片引用】。”\n画面上写着[素材引用]。\n她说，图片参考：\n' + pin('script')
  expect(videoAssetReferenceRange(body)).toBeUndefined()
  const prompt = body + '\n\n' + title + '\n' + pin('diagram')
  expect(videoImageReferenceRange(prompt)).toBeUndefined()
  expect(videoAssetSectionHeader.exec(prompt)?.[0]).toBe(title)
  expect(videoAssetReferenceRange(prompt)).toEqual({start:prompt.indexOf(title)+title.length,end:prompt.length})
  expect(sent(prompt)).toEqual([file('diagram')])
})

it('prefers a dedicated image list, but falls back rather than choosing between two such lists', () => {
  const first = '[素材引用]\n'+pin('actor')+'\n[参考图片]\n'+pin('set')+'\n[动作]\n'+pin('script')
  expect(videoImageReferenceRange(first)?.start).toBe(first.indexOf(pin('set'))-1)
  const ambiguous = first + '\n【图片引用】\n'+pin('prop')
  const prompt = ambiguous+'\n\n'+title+'\n'+pin('diagram')
  expect(videoImageReferenceRange(ambiguous)).toBeUndefined()
  expect(videoImageReferenceRange(prompt)).toBeUndefined()
  expect(videoAssetReferenceRange(prompt)?.start).toBe(prompt.indexOf(title)+title.length)
  expect(sent(prompt)).toEqual(['actor','set','prop','diagram'].map(file))
})

it('does not count the same chip twice or let a diagram title become a scene anchor', () => {
  const prompt = ['[参考图锚定]', pin('set')+' 大厅　场景总图。','【素材引用】',pin('actor'),'',
    title,pin('diagram')+' 站位　场景总图。','[对白]',pin('script')].join('\n')
  expect(videoReferenceListRanges(prompt)).toHaveLength(2)
  expect(videoImageReferenceRange(prompt)?.start).toBe(prompt.indexOf(pin('actor'))-1)
  expect(sent(prompt)).toEqual(['set','actor','diagram'].map(file))
  expect([...sceneAnchorLocations(prompt).values()].map(item=>item.url)).toEqual([file('set')])
})

it.each([
  ['当前有效参考素材 / ACTIVE REFERENCES','环境氛围与空间层次 / Atmosphere & Spatial Layers'],
  ['场景与角色设定 / Set & Character Setup (Active References)','现场气氛与环境活动 / Atmosphere & Environmental Activity'],
  ['素材与声音规则','- 声音规则：保留现场声。'],
])('preserves explicit model slot validation for %s', (heading, next) => {
  const original = [heading,'- '+pin('set')+' 门边：夜间的门口。',next,pin('script')].join('\n')
  expect(sent(original)).toEqual([])
  expect(videoAssetReferenceRange(original)).toBeUndefined()
  const prompt = original.replace(next,'\n'+title+'\n'+pin('diagram')+'\n\n'+next)
  expect(videoImageReferenceRange(prompt)?.end).toBe(prompt.indexOf(next))
  expect(sent(prompt)).toEqual([file('diagram')])
})

it.each(['\n','\r\n'])('inserts ordinary assets before a diagram and preserves line endings (%j)',nl=>{
  const diagram = title + nl + pin('diagram') + ' 这是人物站位参考图。'
  const entry = '@新人物 <造型保持不变>'
  const update = (text:string)=>upsertPromptAssetReference(text,'新人物','造型保持不变')
  for (const [text, after] of [
    ['原文'+nl+nl, '原文'+nl+nl+'【素材引用】'+nl],
    ['【资产引用】'+nl+pin('actor')+nl+nl,'【资产引用】'+nl+pin('actor')+nl],
    ['【资产引用】'+nl+nl,'【资产引用】'+nl],
  ]) {
    const expected = after + entry + nl + nl + diagram
    expect(update(text+diagram)).toBe(expected)
    expect(update(expected)).toBe(expected)
  }
})
