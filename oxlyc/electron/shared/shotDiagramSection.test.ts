import { expect, it } from 'vitest'
import { explicitShotDiagramReferenceUrls, promptWithShotBlockingMentions, shotBlockingMentionLine,
  shotBlockingReferenceRemoval, syncShotBlockingMentions, type ShotBlockingMentionRow } from './shotBlockingMentions'
import { videoPromptWithBlockingEndpoints } from './shotBlockingVideoPrompt'
import { videoReferenceListRanges } from './drama/sceneAnchorReference'
import { upsertPromptAssetReference } from './assetReferenceName'
import { layoutShotDiagramSection } from './shotDiagramInstruction'

const heading = '【人物站位参考图｜严禁入镜】'
const url = 'file:///standing.png'
const cast = '@[asset:file%3A%2F%2F%2Factor.png] 布琳的造型'
const table = '@[asset:file%3A%2F%2F%2Ftable.png] 工具台'
const first: ShotBlockingMentionRow = {role:'start',imageId:'first',title:'开始',resultId:'f1',url}
const last: ShotBlockingMentionRow = {role:'end',imageId:'last',title:'结尾',resultId:'f2',url:'file:///end.png'}
const rows = [first,last]

it.each(['[素材引用]','【资产引用】','参考图：','【图片参考】','### 图片引用','## Image References','[参考图锚定]'])(
  'keeps both diagrams after the existing %s list and before action', label => {
    for (const nl of ['\r\n','\n']) {
      const refs = ['前言',label,cast,table].join(nl)
      const script = ['[剧本原文]','布琳说：“把图给我。”'].join(nl)
      const base = refs + nl + nl + script
      const caption = [heading,...rows.map(row => shotBlockingMentionLine(row))].join(nl)
      const actual = promptWithShotBlockingMentions(base,rows)
      expect(actual).toBe([refs,caption,script].join(nl+nl))
      expect(promptWithShotBlockingMentions(actual,rows)).toBe(actual)
      expect(promptWithShotBlockingMentions(actual,[],undefined,rows)).toBe(base)
      expect(explicitShotDiagramReferenceUrls(actual,rows.map(row=>row.url))).toEqual(rows.map(row=>row.url))
      const sent = videoReferenceListRanges(actual).map(({start,end})=>actual.slice(start,end)).join('')
      expect(sent.match(/@\[asset:/gu)).toHaveLength(4)
      expect(sent).not.toContain('把图给我')
    }
  })

it.each(['自由格式的提示词','[剧本原文]\n布琳说：“【资产引用】是什么？”','[参考图]\n'+cast+'\n[图片引用]\n'+table,
  '## 图片参考\n'+cast+'\n## Reference Images\n'+table+'\n## Dialogue\nDo not edit.'])(
  'falls back to a single, readable final subsection on missing or ambiguous headings (%#)', input => {
    const placed = promptWithShotBlockingMentions(input,rows)
    expect(placed).toBe([input,'',heading,...rows.map(row=>shotBlockingMentionLine(row))].join('\n'))
    expect(promptWithShotBlockingMentions(placed,rows)).toBe(placed)
    expect(layoutShotDiagramSection(placed)).toBe(placed)
    expect(promptWithShotBlockingMentions(placed,[],undefined,rows)).toBe(input)
    expect(explicitShotDiagramReferenceUrls(placed,[url,last.url])).toEqual([url,last.url])
  })

it('keeps the picture subsection last when the assistant adds another ordinary asset',()=>{
  const initial = promptWithShotBlockingMentions('[资产引用]\n'+cast+'\n\n[正文]\n剧本。',[first])
  const next = upsertPromptAssetReference(initial,'奶瓶','瓶底朝向门口')
  expect(next).toContain(cast+'\n@奶瓶 <瓶底朝向门口>\n\n'+heading+'\n'+shotBlockingMentionLine(first))
  expect(layoutShotDiagramSection(next)).toBe(next)
})

it.each(['\n','\r\n'])('moves a standalone diagram into the new template’s image list once (%j)',nl=>{
  const script = '[剧本原文]'+nl+'手写内容'
  const prompt = promptWithShotBlockingMentions(script,[first])
  const refs = '## Image References'+nl+cast
  const changed = layoutShotDiagramSection(refs+nl+nl+prompt)
  expect(changed).toBe([refs,heading+nl+shotBlockingMentionLine(first),script].join(nl+nl))
  expect(layoutShotDiagramSection(changed)).toBe(changed)
})

it.each(['[剧本原文]\r\n室内。','[资产引用]\r\n'+cast+'\r\n\r\n[动作]\r\n室内。'])(
  'preserves the prompt and removes the empty subsection after the last file is detached (%#)',prompt=>{
    const video = {id:'v',kind:'video',prompt,meta:{shotBlockingReferenceMentions:true}}
    const image = {id:'i',kind:'image',title:'站位',meta:{sceneDraftKey:'shot-blocking:v',blockingForVideoNodeId:'v'},
      result:{id:'f1',type:'image',url}}
    const nodes=syncShotBlockingMentions([video,image])
    const ready=nodes[0]
    expect(ready.prompt).toContain(heading+'\r\n@[asset:')
    expect(syncShotBlockingMentions(nodes)).toBe(nodes)
    expect(syncShotBlockingMentions(nodes,{upgradeExistingOnly:true})).toBe(nodes)
    expect(videoPromptWithBlockingEndpoints(ready.prompt!,ready,nodes,[url])).toBe(ready.prompt)
    expect(shotBlockingReferenceRemoval(ready,nodes,url)?.prompt).toBe(prompt)
  })
