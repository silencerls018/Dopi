import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect,it } from 'vitest'
import { parseShotBlockingModelChoice, setShotBlockingModelChoice } from '../../../../electron/shared/shotBlockingModelChoice'
import { shotComposerModelOptions, shotQuestionCatalog } from './shotModelCatalog'
import { CanvasAssistantComposer } from './CanvasAssistantComposer'
import { isShotBlockingDraftRequest } from './shotBlockingDraft'

it('offers the picker on drawing requests, and keeps ordinary materials, consultation and negatives quiet',()=>{
  for (const text of ['请生成下一镜的站位图','把所有逐镜站位重做一遍','帮我画一下人物位置图',
    '把人物站位图的提示词以图片节点的方式建立出来。用GPT模型生成','给01B做站位图，不要显示在成片里','我想选一下站位图模型',
    '请给 01B 雨夜入场的视频镜头生成一张 16:9、2160p 的 6home 站位图。','先给人物画一张站位图，再写图例',
    '我想要一张站位图','请修改这张站位图','请重做这场的站位图，保留我的附件。']) {
    expect(isShotBlockingDraftRequest(text)).toBe(true)
    expect(renderToStaticMarkup(<CanvasAssistantComposer draft={text} busy={false} onDraftChange={()=>{}} onSubmit={()=>{}} onStop={()=>{}}/>)).toContain('选站位图模型')
  }
  for (const text of ['生成角色的正面图','不要重新生成站位图','别再画站位图，帮我生成角色头像','站位图怎么选模型？','读取镜头站位','帮我整理画布连线','']) {
    expect(isShotBlockingDraftRequest(text)).toBe(false)
  }
})

it.each([
  '不用站位图，帮我生成普通视频。', '生成一张人物立绘，站位图以后再说。',
  '角色图给我选个模型；这张站位图我只想看看。','按已有站位图生成视频。','生成视频需要站位图吗？',
  '只核对已经生成的站位图。','刚才生成站位图了吗？','没让你生成站位图。','帮我生成站位图的文字说明。',
  '请为已生成的站位图写一句话。','把站位图的提示词以图片节点的方式建立出来，只写词。',
  '如果生成站位图就把颜色写上去。','生成站位图的时候自动补说明就行。','请生成站位图，不用出图了，只要文字说明。',
  '帮我生成一个着重人物站位的分镜','帮我设计一套人物站位并做成分镜','生成视频并解释什么是站位图',
  '帮我生成一个采用站位图的分镜','生成一段突出人物站位的视频','把已有站位图作为参考生成一个视频',
  '别画站位图。','不生成站位图。','生成视频需要站位图。','不用把站位图提示词创建成图片节点。用GPT模型生成。',
])('keeps the composer quiet for ordinary, opt-out and text-only requests: %s',text=>{
  expect(isShotBlockingDraftRequest(text)).toBe(false)
})
it('round trips one or both chosen stages, slash-bearing keys, custom prose, duplicate display names, and empty selections',()=>{
  const original='请重画人物站位图。\r\n首图模型：我手写的描述。\r\n'
  const initial={vendor:'alpha/1',modelKey:'shared/A',label:'供应商 · 模型'}
  const edit={vendor:'beta',modelKey:'edit/2',label:'供应商 · 模型'}
  const first=setShotBlockingModelChoice(original,'initial',initial)
  expect(first).toBe(original+'\r\n站位首图模型：供应商 · 模型 [alpha%2F1/shared%2FA]')
  expect(parseShotBlockingModelChoice(first)).toEqual({initial:{vendor:'alpha/1',modelKey:'shared/A'}})
  const both=setShotBlockingModelChoice(first,'edit',edit)
  expect(parseShotBlockingModelChoice(both)).toEqual({initial:{vendor:'alpha/1',modelKey:'shared/A'},edit:{vendor:'beta',modelKey:'edit/2'}})
  const justEdit=setShotBlockingModelChoice(both,'initial')
  expect(parseShotBlockingModelChoice(justEdit)).toEqual({edit:{vendor:'beta',modelKey:'edit/2'}})
  expect(setShotBlockingModelChoice(justEdit,'edit')).toBe(original)
  const human='站位首图模型：模型 [a/%zz]\n站位首图模型：模型 [a/%0Ab]\n站位改图模型：模型 [a/b]，待确定'
  expect(parseShotBlockingModelChoice(human)).toEqual({})
  expect(setShotBlockingModelChoice(human,'initial',initial).startsWith(human+'\n')).toBe(true)
})
it('lists only enabled models from enabled suppliers with verified capabilities, distinguishing vendor identities',()=>{
  const vendors=[{key:'alpha',name:'同名商家',enabled:true,hasApiKey:true},{key:'beta',name:'同名商家',enabled:true,hasApiKey:true},{key:'off',name:'关闭',enabled:false,hasApiKey:true}]
  const model=(vendorKey:string,modelKey:string,imageTaskKinds?:string[],enabled=true)=>({vendorKey,modelKey,labelZh:'共同名字',enabled,imageTaskKinds})
  const models=[model('alpha','one',['text_to_image']),model('beta','one',['image_edit']),model('off','one',['image_edit']),
    model('alpha','off',['image_edit'],false),model('alpha','unknown'),model('beta','video',['text_to_video'])]
  expect(shotComposerModelOptions(models,vendors)).toEqual([
    {label:'同名商家 · 共同名字（alpha/one）',modelKey:'one',vendor:'alpha',vendorName:'同名商家',imageTaskKinds:['text_to_image']},
    {label:'同名商家 · 共同名字（beta/one）',modelKey:'one',vendor:'beta',vendorName:'同名商家',imageTaskKinds:['image_edit']},
  ])
})
it('uses the current directory supplier name and falls back to the raw key for a blank name',()=>{
  const model={vendorKey:'sixhome',modelKey:'image',labelZh:'图像引擎',enabled:true,imageTaskKinds:['image_edit']}
  const options=(name:string)=>shotComposerModelOptions([model],[{key:'sixhome',name,enabled:true,hasApiKey:true}])
  expect(options('内部制片账号')[0]).toMatchObject({vendor:'sixhome',label:'内部制片账号 · 图像引擎'})
  expect(options(' ')[0].label).toBe('sixhome · 图像引擎')
})
it('shows only the connected platform’s image models and no choices after disconnect',()=>{
  const vendors=[
    {key:'libtv-live',name:'LibTV',enabled:true,authType:'bearer',hasApiKey:true},
    {key:'sixhome',name:'6home',enabled:true,authType:'none',hasApiKey:false},
    {key:'custom-api',name:'自定义 API',enabled:true,authType:'x-api-key',hasApiKey:false},
  ]
  const models=vendors.map(({key})=>({vendorKey:key,modelKey:'studio',labelZh:'Studio',enabled:true,imageTaskKinds:['text_to_image']}))
  expect(shotComposerModelOptions(models,vendors).map(option=>option.label)).toEqual(['LibTV · Studio'])
  expect(shotComposerModelOptions(models,vendors.map(vendor=>({...vendor,hasApiKey:false})))).toEqual([])
})
it('shows the entire eligible live directory after exclusions even when the old five choices were all LibTV',()=>{
  const lib={vendor:'libtv-live',vendorName:'LibTV',modelKey:'studio',label:'LibTV · Studio',imageTaskKinds:['image_edit']}
  const other=Array.from({length:130},(_,index)=>({...lib,vendor:'other',vendorName:'其他',modelKey:'edit-'+index}))
  const initial={...other[0],modelKey:'no-edit',imageTaskKinds:['text_to_image']}
  const catalog=[lib,...other,initial]
  expect(shotQuestionCatalog(catalog,{phase:'edit'},[],['我都说了不要显示libtv的你怎么还是先呢显示别的模型'])).toEqual(other)
  expect(shotQuestionCatalog(catalog,{phase:'initial'},['不要LibTV'],[])).toEqual([initial])
  expect(shotQuestionCatalog(catalog,{phase:'edit',includeVendors:['libtv-live']},['不要LibTV'],[])).toEqual([lib])
  expect(shotQuestionCatalog(catalog,{phase:'edit',excludeVendors:['libtv-live']},[],['只用LibTV'])).toEqual([lib])
  expect(shotQuestionCatalog([],{phase:'edit'},[],[])).toEqual([])
})
