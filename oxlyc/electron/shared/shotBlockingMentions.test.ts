import { expect, it } from 'vitest'
import { explicitShotDiagramReferences, explicitShotDiagramReferenceUrls, promptWithShotBlockingMentions, shotBlockingMentionLine, shotBlockingMentionRows, syncShotBlockingMentions } from './shotBlockingMentions'

const url='oxlyc-local://asset/P/images/A%20B.png'
const picture=(id:string,street:string)=>({type:'image',id,url:street})
const video={id:'v2',kind:'video',title:'N02',prompt:'剧本',meta:{shotBlockingReferenceMentions:true,shotBlockingEndpoints:{startVideoId:'v1',endVideoId:'v2'}}}
const oldFile={...picture('old',url),shotBlockingCue:{actors:[{name:'A',color:'蓝',position:'长桌南侧，右手平放桌面',facing:'朝北'}]}}
const base={id:'a',kind:'image',title:'站位',result:picture('new','file:///new.png'),history:[oldFile],
  meta:{blockingForVideoNodeId:'v1',sceneDraftKey:'shot-blocking:v1',shotBlockingCue:{actors:[{name:'A',color:'蓝'}]}}}
const end={id:'b',kind:'image',title:'站位',result:{...picture('changed','file:///changed.png'),shotBlockingCue:{
  actors:[{name:'A',color:'蓝',position:'长桌南侧',endPosition:'走到门外的走廊'}]}},
  meta:{blockingForVideoNodeId:'v2',sceneDraftKey:'shot-blocking:v2',blockingBaseImageNodeId:'a',blockingBaseResultId:'old'}}
const nodes=[{id:'v1',kind:'video',title:'N01'},base,video,end]
it('keeps the specifically selected historic image for the start, and a separate current end',()=>{
  const rows=shotBlockingMentionRows(video,nodes)
  expect(rows.map(r=>[r.role,r.resultId,r.legend])).toEqual([['start','old','蓝＝A'],['end','changed','蓝＝A']])
  expect(rows.map(r=>r.description)).toEqual(['A（蓝线）在长桌南侧，朝北。','A（蓝线）走到门外的走廊。'])
  expect(shotBlockingMentionLine(rows[0])).toBe('@[asset:'+encodeURIComponent(url)+'] 这是人物站位参考图（开场）。'
    + '仅参考人物的相对位置、朝向和走位。严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。'
    + 'A（蓝线）在长桌南侧，朝北。图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。角色沿用原造型。')
  const same=shotBlockingMentionRows({...video},nodes.map(n=>n===end?{...end,result:picture('same-url',url)}:n))
  expect(same.map(r=>r.role)).toEqual(['both'])
  expect(shotBlockingMentionRows(video,nodes.map(n=>n===end?{...end,result:undefined}:n)).map(r=>r.role)).toEqual(['start'])
})
it('upgrades only original generated rows; a removed chip or a handwritten caption stays as the editor saved it',()=>{
  const [start,endRow]=shotBlockingMentionRows(video,nodes)
  const manual=shotBlockingMentionLine(endRow,true).replace('蓝＝A','我写的收尾站位')
  const old=['[素材引用]',shotBlockingMentionLine(start,true),manual,'[对白]','原文'].join('\r\n')
  const snapshot=nodes.map(n=>n===video?{...video,prompt:old}:n)
  const upgraded=syncShotBlockingMentions(snapshot,{upgradeExistingOnly:true})
  const expected = ['[素材引用]',manual,'','【人物站位参考图｜严禁入镜】',shotBlockingMentionLine(start),'[对白]','原文'].join('\r\n')
  expect(upgraded.find(n=>n.id===video.id)).toMatchObject({prompt:expected})
  expect(syncShotBlockingMentions(upgraded,{upgradeExistingOnly:true})).toBe(upgraded)
  const cut=nodes.map(n=>n===video?{...video,prompt:'[素材引用]\n'+manual}:n)
  expect(syncShotBlockingMentions(cut,{upgradeExistingOnly:true})).toBe(cut)
  const afterDelivery=syncShotBlockingMentions(snapshot).find(n=>n.id===video.id)!.prompt!
  expect(afterDelivery).toContain(manual)
  expect(afterDelivery.split(encodeURIComponent(endRow.url))).toHaveLength(2)
})
it('upgrades previous generated captions using the matching file version, while preserving similarly worded script',()=>{
  const [start]=shotBlockingMentionRows(video,nodes)
  const caption=shotBlockingMentionLine(start)
  const chip='@[asset:'+encodeURIComponent(start.url)+']'
  const legacy='起始站位图：'+chip+' '+start.sourceTitle+'（仅供人物位置参考）'
  const rich='起始站位图：'+chip+' '+start.title+'。'+start.description+'（仅供人物位置参考）'
  const previous='起始站位图：'+chip+' '+start.description+'（仅供人物位置参考）'
  const previousFull='起始站位图：'+chip+' '+start.description+'这张图片只用于说明人物站位。图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。角色沿用原造型。'
  for (const row of [legacy,rich,previous,previousFull]) {
    const target={...video,prompt:'[素材引用]\r\n'+row+'\r\n[对白]\r\n'+row}
    const synced=syncShotBlockingMentions([...nodes.filter(n=>n!==video),target],{upgradeExistingOnly:true})
    expect(synced.at(-1)?.prompt).toBe('[素材引用]\r\n\r\n【人物站位参考图｜严禁入镜】\r\n'+caption+'\r\n[对白]\r\n'+row)
  }
})
it('replaces a superseded generated caption on delivery without changing a manually annotated old version',()=>{
  const first={...end.result,shotBlockingCue:{actors:[{name:'乙',color:'紫',position:'窗前'}]}}
  const newFile={...picture('current','file:///current.png'),shotBlockingCue:{actors:[{name:'甲',color:'青',position:'门前'}]}}
  const initial=nodes.map(n=>n===end?{...end,result:first}:n)
  const original=syncShotBlockingMentions(initial).find(n=>n.id===video.id)!.prompt!
  const hand='手写说明：@[asset:'+encodeURIComponent(first.url)+'] 我想保留的旧版'
  const target={...video,prompt:original+'\n'+hand}
  const next=syncShotBlockingMentions(nodes.map(n=>n===video?target:n===end?{...end,result:newFile,history:[newFile,first]}:n))
  const prompt=next.find(n=>n.id===video.id)!.prompt!
  expect(prompt).toContain(hand)
  expect(prompt).toContain('甲（青线）在门前')
  expect(prompt).not.toContain('乙（紫线）')
})
it('removes an exact generated row when the shot assigns a different source card',()=>{
  const initial=syncShotBlockingMentions(nodes)
  const shot=initial.find(n=>n.id===video.id)!
  const next=syncShotBlockingMentions(initial.map(n=>n===shot?{...shot,meta:{...shot.meta!,
    shotBlockingEndpoints:{startVideoId:video.id,endVideoId:video.id}}}:n))
  const prompt=next.find(n=>n.id===video.id)!.prompt!
  expect(explicitShotDiagramReferenceUrls(prompt,[url,end.result.url])).toEqual([end.result.url])
  expect(prompt).toContain('这是人物站位参考图（开场与结尾）')
})
it('labels a documented missing end as text and never attaches the beginning file to it',()=>{
  const target={...video,meta:{...video.meta,shotBlockingEndpoints:{startVideoId:'v1',endVideoId:null,note:'走廊里 A 在 B 前方。'}}}
  const snapshot=[base,{id:'v1',kind:'video'},end,target]
  const updated=syncShotBlockingMentions(snapshot).find(n=>n.id===target.id)
  expect(updated).toMatchObject({prompt:expect.stringContaining('结束站位（待补参考图）：走廊里 A 在 B 前方。')})
  expect(updated).not.toMatchObject({prompt:expect.stringContaining('这是人物站位参考图（结尾）')})
})
it.each(['\n','\r\n'])('round trips native mentions and every preexisting authored line (%j)',nl=>{
  const chip='@[asset:'+encodeURIComponent(url)+']'
  const authored=['开头','[素材引用]','@站位 作为甲乙站位参考','@[asset:https://x/actor.png] 人物','', '[对白]',chip].join(nl)
  const rows=shotBlockingMentionRows(video,nodes)
  const prompt=promptWithShotBlockingMentions(authored,rows)
  expect(prompt.indexOf(chip+' 这是人物站位参考图（开场）')).toBeGreaterThan(prompt.indexOf('人物'))
  expect(promptWithShotBlockingMentions(prompt,rows)).toBe(prompt)
  expect(promptWithShotBlockingMentions(prompt,[],undefined,rows)).toBe(authored)
  expect(explicitShotDiagramReferenceUrls(prompt,[url,end.result.url])).toEqual([url,end.result.url])
  expect(explicitShotDiagramReferenceUrls(authored,[url])).toEqual([])
  expect(explicitShotDiagramReferenceUrls('[素材引用]'+nl+chip+' '+chip+' @站位 @[node:b]',[url,'b'])).toEqual([url])
})
it('reads the role of the same file from either caption style even after a user edits the details',()=>{
  const [row]=shotBlockingMentionRows(video,nodes)
  for (const role of ['start','end','moment','both'] as const) {
    const ref = {...row,role}
    const updated = shotBlockingMentionLine(ref).replace(row.description!, '手写朝向。')
    expect(explicitShotDiagramReferences('[素材引用]\n'+updated+'\n'+shotBlockingMentionLine(ref,true)))
      .toEqual([{role,url},{role,url}])
  }
})
it('updates opted-in prompts only and only once',()=>{
  const updated=syncShotBlockingMentions(nodes)
  expect(updated.find(n=>n.id==='v1')).toBe(nodes[0])
  expect(updated.find(n=>n.id==='v2')).not.toBe(video)
  expect(syncShotBlockingMentions(updated)).toBe(updated)
})
