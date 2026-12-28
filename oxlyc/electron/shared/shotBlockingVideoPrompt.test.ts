import { expect, it } from 'vitest'
import { formatShotBlockingCue } from './shotBlockingDraft'
import { videoPromptWithBlockingEndpoints } from './shotBlockingVideoPrompt'
import { shotBlockingMentionLine, shotBlockingMentionRows } from './shotBlockingMentions'

const video=(id:string)=>({id,kind:'video',title:id,meta:{} as Record<string,unknown>})
const cue={actors:[{name:'黎',color:'红色',position:'门左',facing:'北',endPosition:'过道'}]}
const image=(id:string,owner:string,actors=cue.actors)=>({id,kind:'image',meta:{blockingForVideoNodeId:owner,
  sceneDraftKey:'shot-blocking:'+owner,shotBlockingCue:{actors}}})
it('leaves an ordinary video untouched when a drawing was drafted but never selected or connected',()=>{
  const v=video('plain'), draft=image('drawing',v.id), original='【剧本原文】\n黎站在窗边。'
  const ready={...draft,result:{id:'rendered',type:'image',url:'https://fixture.test/unused.png'}}
  expect(videoPromptWithBlockingEndpoints(original,v,[v,draft])).toBe(original)
  expect(videoPromptWithBlockingEndpoints(original,v,[v,ready])).toBe(original)
})
it('adds only the evidenced endpoint and the note, and merges both endpoints on a shared diagram',()=>{
  const v=video('n2'), own=image('i2',v.id)
  const note='最后切走廊，终点无对应图。'
  v.meta.shotBlockingEndpoints={startVideoId:v.id,endVideoId:null,note}
  const original='完整原文\n[素材引用]\n'+formatShotBlockingCue(cue)
  const outgoing=videoPromptWithBlockingEndpoints(original,v,[v,own])
  expect(outgoing).toContain('起始站位：黎（线色：红色）位于门左，面向北。')
  expect(outgoing).toContain(note)
  expect(outgoing).not.toContain('结束站位')
  expect(outgoing).not.toContain('本镜站位（逐镜线稿）')
  v.meta.shotBlockingEndpoints={startVideoId:v.id,endVideoId:v.id}
  const merged=videoPromptWithBlockingEndpoints(original,v,[v,own])
  expect(merged).toContain('起止站位（同图）：黎（线色：红色）位于门左，面向北，移至过道。')
  expect(merged.match(/黎（/g)).toHaveLength(1)
  expect(videoPromptWithBlockingEndpoints(merged,v,[v,own])).toBe(merged)
  expect(videoPromptWithBlockingEndpoints(original,v,[v])).toBe(original)
})

it('preserves hand-written timing by the native @ and upgrades only the matching old caption once',()=>{
  const v=video('n2')
  v.meta.shotBlockingEndpoints={startVideoId:'n1',endVideoId:v.id,note:'结尾在门口。'}
  const result={type:'image',id:'selected',url:'file:///selected.png',shotBlockingCue:cue}
  const start={...image('i1','n1'),result}
  const end={...image('i2','n2'),result:{...result,id:'end',url:'file:///end.png'}}
  const nodes=[v,start,end]
  const rows=shotBlockingMentionRows(v,nodes)
  const handwritten='起始站位图：@[asset:'+encodeURIComponent(result.url)+'] 第一句台词前保持门左，照原位。'
  const body='镜头原文\r\n[素材引用]\r\n'+handwritten+'\r\n'+shotBlockingMentionLine(rows[1],true)+'\r\n[对白]\r\n结尾在门口。'
  const urls=rows.map(row=>row.url)
  const sent=videoPromptWithBlockingEndpoints(body,v,nodes,urls)
  expect(sent).toContain(handwritten)
  expect(sent).toContain(shotBlockingMentionLine(rows[1]))
  expect(sent.match(/最终视频中不得出现。/gu)).toHaveLength(1)
  expect(sent.match(/结尾在门口。/gu)).toHaveLength(1)
  expect(sent.match(/@\[asset:/gu)).toHaveLength(2)
  expect(videoPromptWithBlockingEndpoints(sent,v,nodes,urls)).toBe(sent)
})

it('describes the historical @ file that is actually sent, using its own cast, colors and positions',()=>{
  const v=video('v')
  v.title='N17'
  const saved={type:'image',id:'first',url:'file:///first.png',shotBlockingCue:{actors:[
    {name:'林',color:'靛蓝',position:'窗左',facing:'东'},
    {name:'沈',color:'深红',position:'桌前',facing:'窗户'},
  ]}}
  const latest={...saved,id:'latest',url:'file:///latest.png',shotBlockingCue:{actors:[{name:'新角色',color:'绿',position:'门外'}]}}
  const node={...image('drawing',v.id),title:'站位 N17',result:latest,history:[latest,saved]}
  const chip='@[asset:'+encodeURIComponent(saved.url)+']'
  const line='起止站位图：'+chip+' '+node.title+'（仅供人物位置参考）'
  for (const reference of [line,chip]) {
    const original='[素材引用]\r\n'+reference+'\r\n[对白]\r\n'+line
    const submitted=videoPromptWithBlockingEndpoints(original,v,[v,node],[saved.url])
    expect(submitted).toContain(chip+' 这是人物站位参考图（开场与结尾）。')
    expect(submitted).toContain('包括首帧、尾帧和转场。林（靛蓝线）在窗左，面向东；沈（深红线）在桌前，面向窗户。')
    expect(submitted).not.toContain('新角色')
    expect(submitted.split(node.title)).toHaveLength(2) // The authored dialogue still contains the source title.
    expect(videoPromptWithBlockingEndpoints(submitted,v,[v,node],[saved.url])).toBe(submitted)
  }
})

it('uses just the explicit colors from an old submission beside manually revised blocking',()=>{
  const v=video('scene'), pin={type:'image',id:'old',url:'file:///legacy.png',
    provenance:{prompt:'原画稿。\n林（深蓝线）坐在桌南；沈（深红线）坐在桌北。'}}
  const drawing={id:'draw',kind:'image',title:'旧画',result:pin,meta:{blockingForVideoNodeId:v.id,sceneDraftKey:'shot-blocking:'+v.id}}
  const chip='@[asset:'+encodeURIComponent(pin.url)+']'
  const hand='本镜站位（逐镜线稿）：林坐在桌西，沈坐在桌东。'
  const original='[素材引用]\n'+hand+'\n起止站位图：'+chip+' 旧画（仅供人物位置参考）\n[对白]\n保持原文。'
  v.meta.shotBlockingCueLine=hand
  const outgoing=videoPromptWithBlockingEndpoints(original,v,[v,drawing],[pin.url])
  expect(outgoing).toContain(chip+' 这是人物站位参考图（开场与结尾）。')
  expect(outgoing).toContain('包括首帧、尾帧和转场。林（深蓝线）、沈（深红线）。')
  expect(outgoing).toContain('手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。')
  expect(outgoing).toContain(hand)
  expect(outgoing).not.toMatch(/桌南|桌北/u)
})
