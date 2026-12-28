import { expect, it } from 'vitest'
import { applyShotBlockingCue, formatShotBlockingCue, type ShotBlockingCue } from './shotBlockingDraft'
import { explicitShotDiagramReferenceUrls, shotBlockingMentionLine, shotBlockingMentionRows,
  shotBlockingReferenceRemoval, syncShotBlockingMentions } from './shotBlockingMentions'
import { videoPromptWithBlockingEndpoints } from './shotBlockingVideoPrompt'

const cue = {
  actors: [
    { name: '布琳', color: '浅黄色', position: '工具台外侧俯身、指尖捏瓶', facing: '篮内婴儿' },
    { name: '卡尔文·里德', color: '橙色', position: '桌上藤篮内仰卧', facing: '奶嘴' },
    { name: '赫尔姆', color: '浅红色', position: '库门旁', facing: '奶瓶', endPosition: '工具台靠门的短边、俯身扶住瓶底' },
  ],
  appliesTo: '赫尔姆从库门走来帮布琳扶住奶瓶，孩子刚含稳。',
}
const opening = '开场状态｜奶箱落在工具台边，布琳趴向篮子，卡尔文正哭，门口还空着。'
const spatial = '空间与朝向｜篮子靠工具台，赫尔姆从库门一侧靠近，布琳在篮子与他之间转身，始终托平篮底。'
const movement = '动作连续性｜捏瓶绕过脸颊，压低视线再试。赫尔姆侧头过门，扶住瓶底调整角度，两人都不敢再动。'
const ending = '结束状态｜奶嘴含稳，布琳夹着瓶身，赫尔姆扶瓶，篮下露出布角。'
const original = ['[素材引用]', '@布琳 <服装保持不变>', '', '[场景与动作连续性]', opening, spatial, movement, ending,
  '[剧本原文]', '赫尔姆说：“空间与朝向｜门口。”'].join('\n')
const url = 'file:///drawing.png'
const file = { id: 'first', type: 'image', url, shotBlockingCue: cue }
const drawing = { id: 'i', kind: 'image', title: '线稿', meta: { sceneDraftKey: 'shot-blocking:v', blockingForVideoNodeId: 'v', shotBlockingCue: cue } }
type Node = { id: string; kind: string; prompt?: string; meta?: Record<string,unknown>; locked?: boolean; result?: unknown; history?: unknown }
function stage(prompt = original, data: ShotBlockingCue = cue, meta: Record<string,unknown> = {}): Node {
  return { id: 'v', kind: 'video', prompt: applyShotBlockingCue(prompt, data, meta.shotBlockingCueLine as string | undefined),
    meta: { ...meta, shotBlockingReferenceMentions: true, shotBlockingCueLine: formatShotBlockingCue(data) } }
}

function expectMerged(prompt: string, eol = '\n') {
  expect(prompt).toContain(opening + eol + spatial + '按各自出场时点，布琳在工具台外侧俯身，面向篮内婴儿；' +
    '卡尔文·里德在桌上藤篮内仰卧，面向奶嘴；赫尔姆在库门旁，面向奶瓶。' + eol + movement + eol +
    ending + '赫尔姆在工具台靠门的短边。' + eol + '[剧本原文]' + eol + '赫尔姆说：“空间与朝向｜门口。”')
  expect(prompt).toContain('@布琳 <服装保持不变>')
  expect(prompt.match(/浅黄色＝布琳、橙色＝卡尔文·里德、浅红色＝赫尔姆/g)).toHaveLength(1)
  expect(prompt.match(/最终视频中不得出现/g)).toHaveLength(1)
  expect(prompt.match(/工具台靠门的短边/g)).toHaveLength(1)
  expect(prompt).not.toMatch(/本镜站位|适用范围|孩子刚含稳|指尖捏瓶|俯身扶住瓶底|起止站位（同图）|\r\r/)
}

it.each(['\n','\r\n'])('integrates draft, delivery, reopen and sent prompt without changing authored timing (%j)', eol => {
  const before = stage(original.replaceAll('\n',eol))
  const draft = syncShotBlockingMentions<Node>([before,drawing])
  expectMerged(draft[0].prompt!,eol)
  expectMerged(videoPromptWithBlockingEndpoints(draft[0].prompt!,draft[0],draft),eol)
  expect(syncShotBlockingMentions(draft)).toBe(draft)
  const ready = syncShotBlockingMentions([draft[0],{...drawing,result:file}])
  expectMerged(ready[0].prompt!,eol)
  expect(ready[0].prompt).toContain('@[asset:'+encodeURIComponent(url)+'] 这是人物站位参考图（开场与结尾）。')
  expect(ready[0].prompt!.match(/严禁在视频的任何一帧中展示本图或其局部/g)).toHaveLength(1)
  expect(explicitShotDiagramReferenceUrls(ready[0].prompt!,[url])).toEqual([url])
  expect(syncShotBlockingMentions(ready,{upgradeExistingOnly:true})).toBe(ready)
  expect(syncShotBlockingMentions(ready)).toBe(ready)
  const sent = videoPromptWithBlockingEndpoints(ready[0].prompt!,ready[0],ready,[url])
  expect(sent).toEqual(ready[0].prompt)
  expectMerged(sent,eol)
  expect(videoPromptWithBlockingEndpoints(sent,ready[0],ready,[url])).toBe(sent)
})

it('upgrades an old file-backed video without changing original dialogue or reattaching a deleted file',()=>{
  const video = stage()
  const image = {...drawing,result:file}
  const caption = shotBlockingMentionLine(shotBlockingMentionRows(video,[video,image])[0])
  const old = {...video,prompt:video.prompt!.replace('@布琳',caption+'\n@布琳')}
  const loaded = syncShotBlockingMentions<Node>([old,image],{upgradeExistingOnly:true})
  expectMerged(loaded[0].prompt!)
  const removed = shotBlockingReferenceRemoval(loaded[0],loaded,url)!
  expect(removed.prompt).not.toContain('@[asset:')
  const after = syncShotBlockingMentions([{...loaded[0],...removed},image])
  expect(after[0].prompt).not.toContain('@[asset:')
  const withoutChip = syncShotBlockingMentions<Node>([video,image],{upgradeExistingOnly:true})
  expect(withoutChip[0].prompt).not.toContain('@[asset:')
  expectMerged(withoutChip[0].prompt!)
})

it('migrates a prior compact legend or pending draft without duplicating spatial details or restoring a removed file', () => {
  const video = stage()
  const image = {...drawing,result:file}
  const oldLine = formatShotBlockingCue(cue,true)
  const pending = {...video,prompt:video.prompt!.replace(formatShotBlockingCue(cue),oldLine),meta:{...video.meta,shotBlockingCueLine:oldLine}}
  const [ready] = syncShotBlockingMentions<Node>([pending,image])
  expectMerged(ready.prompt!)
  const previous = '这张图片只用于说明人物站位。图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。角色沿用原造型。'
  const parts = ready.meta!.shotBlockingContinuity as {legend:string}
  const oldCaption = '起止站位图：@[asset:'+encodeURIComponent(url)+'] 浅黄色＝布琳、橙色＝卡尔文·里德、浅红色＝赫尔姆。'
  const restored = {...ready,meta:{...ready.meta,shotBlockingContinuity:{...parts,legend:previous}},
    prompt:ready.prompt!.replace(/^@\[asset:[^\n]+/mu,oldCaption).replace(parts.legend,previous)}
  expect(restored.prompt).toContain(oldCaption)
  const loaded = syncShotBlockingMentions<Node>([restored,image],{upgradeExistingOnly:true})
  expect(loaded[0]).toEqual(ready)
  expect(syncShotBlockingMentions(loaded,{upgradeExistingOnly:true})).toBe(loaded)
})

it('recognizes accidentally joined headings and preserves the single real continuity section', () => {
  const old = stage()
  old.prompt = old.prompt!.replace('[素材引用]', '[场景与动作连续性][素材引用]')
  const loaded = syncShotBlockingMentions<Node>([old,drawing],{upgradeExistingOnly:true})
  expectMerged(loaded[0].prompt!)
  expect(loaded[0].prompt!.match(/\[场景与动作连续性\]/gu)).toHaveLength(1)
})

it('uses the marked file’s own historical blocking when it differs from the current draft', () => {
  const selected = { ...file, id: 'previous', url: 'file:///previous.png',
    shotBlockingCue: { actors: [{ name: '甲', color: '紫色', position: '帐篷内' }] } }
  const image = { ...drawing, result: file, history: [selected] }
  const video = stage()
  const pinned = video.prompt!.replace('@布琳','起止站位图：@[asset:' + encodeURIComponent(selected.url) + '] 线稿（仅供人物位置参考）\n@布琳')
  const sent = videoPromptWithBlockingEndpoints(pinned,video,[video,image],[selected.url])
  expect(sent).toContain('紫色＝甲。')
  expect(sent).toContain('甲在帐篷内。')
  expect(sent).not.toMatch(/浅黄色|工具台外侧|工具台靠门的短边/)
})

it('does not interpret an unrelated section, a quote or two ambiguous sections as one shot',()=>{
  for(const input of [original.replace('[场景与动作连续性]','[故事]'), original.replace('[场景与动作连续性]', '“[场景与动作连续性]”'),
    original + '\n[场景与动作连续性]\n空间与朝向｜第二场',original.replace(spatial, '')]) {
    const video = stage(input)
    expect(syncShotBlockingMentions<Node>([video,drawing])[0].prompt).toBe(video.prompt)
  }
})

it('preserves authored edits to the fields and never appends a second copy on delivery',()=>{
  const [draft] = syncShotBlockingMentions<Node>([stage(),drawing])
  const changed = {...draft,prompt:draft.prompt!.replace('在库门旁','在库门外侧').replace('工具台靠门的短边','窗边')}
  const ready = syncShotBlockingMentions<Node>([changed,{...drawing,result:file}])
  const sent = videoPromptWithBlockingEndpoints(ready[0].prompt!,ready[0],ready,[url])
  expect(sent).toContain('赫尔姆在库门外侧')
  expect(sent).toContain('赫尔姆在窗边')
  expect(sent).not.toMatch(/在库门旁|靠门的短边|本镜站位/)
  expect(syncShotBlockingMentions(ready)).toBe(ready)
})

it('uses one actual legend per picture and puts the selected start and end in their correct fields',()=>{
  const from = { ...drawing, id:'from', meta:{sceneDraftKey:'shot-blocking:other',blockingForVideoNodeId:'other'},
    result:{...file,url:'file:///other.png',shotBlockingCue:{actors:[{name:'甲',color:'红色',position:'门旁'}]}} }
  const to = {...drawing, result:{...file,shotBlockingCue:{actors:[{name:'甲',color:'深蓝',position:'走廊',endPosition:'楼下'}]}}}
  const video = {id:'v',kind:'video',prompt:original,meta:{shotBlockingReferenceMentions:true,shotBlockingEndpoints:{startVideoId:'other',endVideoId:'v'}}}
  const nodes = syncShotBlockingMentions<Node>([video,from,to])
  const prompt = nodes[0].prompt!
  expect(prompt).toContain('红色＝甲')
  expect(prompt).toContain('深蓝＝甲')
  expect(prompt).toMatch(/@\[asset:[^\n]+\] 这是人物站位参考图（开场）。[^\n]*严禁在视频的任何一帧中展示本图或其局部[^\n]*红色＝甲。/u)
  expect(prompt).toMatch(/@\[asset:[^\n]+\] 这是人物站位参考图（结尾）。[^\n]*严禁在视频的任何一帧中展示本图或其局部[^\n]*深蓝＝甲。/u)
  expect(prompt).toContain(spatial+'按各自出场时点，甲在门旁。')
  expect(prompt).toContain(ending+'甲在楼下。')
  expect(prompt).not.toContain('走廊')
  expect(prompt.match(/最终视频中不得出现/g)).toHaveLength(1)
  expect(videoPromptWithBlockingEndpoints(prompt,nodes[0],nodes,[from.result.url,url])).toBe(prompt)
  expect(syncShotBlockingMentions(nodes)).toBe(nodes)
})
