import { expect, it } from 'vitest'
import { protectShotReferences } from './blockingVideoReferences'
import { shotDiagramMarkerInstruction, withShotDiagramSpatialInstruction } from './shotDiagramInstruction'

it.each(['图','图片','image'])('renumbers @%s throughout the request but annotates the diagram only in the reference section', imageLabel => {
  const tag = '@' + imageLabel
  const original = '[素材引用]\r\n' + tag + '1 人物\r\n' + tag + '3\r\n@音频1\r\n\r\n[剧本原文]\r\n' + tag + '3'
  const project = (text:string, imageOrder:string[]) => withShotDiagramSpatialInstruction(protectShotReferences(text, {}, {
    imageLabel, imageOrder, diagramUrls:['unused','drawing'], explicitDiagramUrls:['drawing'],
  }).prompt)
  const sent = project(original,['actor','unused','drawing'])
  expect(sent).toContain('[素材引用]\r\n' + tag + '1 人物\r\n@音频1\r\n\r\n【人物站位参考图｜严禁入镜】\r\n' + tag + '2 这是人物站位参考图。仅参考人物的相对位置、朝向和走位。')
  expect(sent).toContain('严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。\r\n'+shotDiagramMarkerInstruction)
  expect(sent.endsWith(shotDiagramMarkerInstruction+'角色沿用原造型。\r\n\r\n[剧本原文]\r\n'+tag+'2')).toBe(true)
  expect(project(sent,['actor','drawing'])).toBe(sent)
})

it('keeps handwritten multi-image clauses intact and inserts one warning per drawing before dialogue', () => {
  const manual = '[素材引用]\n人物 @图1，与 @图2 的位置一致，@图2 仅用于开场。'
  const dialogue = '\n[对白]\n“请保留这句。”'
  const sent = protectShotReferences(manual+dialogue,{},{
    imageLabel:'图',imageOrder:['actor','A','B'],diagramUrls:['A','B'],explicitDiagramUrls:['A','B'],
  }).prompt
  expect(sent.startsWith(manual+'\n\n【人物站位参考图｜严禁入镜】\n@图2 这是人物站位参考图。')).toBe(true)
  expect(sent).toContain('\n@图3 这是人物站位参考图。')
  expect(sent.match(/严禁在视频的任何一帧中展示本图或其局部/g)).toHaveLength(2)
  expect(sent.endsWith(dialogue)).toBe(true)
})

it('strengthens an old marker-only instruction just once', () => {
  const old = '[素材引用]\n@图1 '+shotDiagramMarkerInstruction+'\n[剧本原文]\n保留原文。'
  const sent = withShotDiagramSpatialInstruction(old)
  expect(sent).toContain('严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。\n[剧本原文]')
  expect(sent.match(/最终视频中不得出现/g)).toHaveLength(1)
  expect(withShotDiagramSpatialInstruction(sent)).toBe(sent)
})
