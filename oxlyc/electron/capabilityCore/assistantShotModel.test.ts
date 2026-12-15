import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach,beforeEach,expect,it,vi } from 'vitest'
import { mutateCatalog,setModelCatalogModelsEnabled } from '../catalog/catalogStore'
import { beginCanvasAssistantTurn,scopedCanvasParams } from './canvasAssistantScope'
import { dispatch } from './dispatcher'
import { getShotBlockingModelPreferences } from '../settings/shotBlockingModelPreferences'
import type { CanvasChatActivity } from '../shared/canvasChat'

let root:string
beforeEach(()=>{
  root=fs.mkdtempSync(path.join(os.tmpdir(),'standing-choice-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR',root)
  mutateCatalog(tx=>{
    for (const [vendor,taskKind] of [['opening-studio','text_to_image'],['edit-studio','image_edit']]) {
      tx.upsertVendor({key:vendor,name:vendor,enabled:true,authType:'none'})
      tx.upsertModel({vendorKey:vendor,modelKey:'shared/model',labelZh:'线稿服务',kind:'image',enabled:true})
      tx.upsertMapping({id:vendor,vendorKey:vendor,modelKey:'shared/model',taskKind,enabled:true,
        create:{method:'POST',path:'/image',body:{prompt:'{{request.prompt}}',...(taskKind==='image_edit'&&{ref:'{{request.params.image_url}}'})}}})
    }
  })
})
afterEach(()=>{vi.unstubAllEnvs();fs.rmSync(root,{recursive:true,force:true})})

it.each(['workbuddy','hermes'])('asks on first use, remembers the clicked option across %s conversations, and asks again if unavailable',async agent=>{
  const events:CanvasChatActivity[]=[]
  const context={makeGateway:vi.fn(),runTask:vi.fn()}
  const draft={key:'opening',title:'站位',kind:'image',prompt:'人物站在门口。',blockingForVideoNodeId:'N01',
    modelKey:'shared/model',vendor:'opening-studio',shotBlockingCue:{actors:[]}}
  const request={action:'place',scene:'01',drafts:[draft]}
  const scope={projectId:'project-a',canvasId:'01',agent}
  const release=beginCanvasAssistantTurn({...scope,message:'给这场做站位图'},event=>events.push(event))
  try {
    await expect(dispatch('canvas.scene',scopedCanvasParams(scope,'canvas.scene',{request}),context)).rejects.toThrow('已在聊天中')
    expect(getShotBlockingModelPreferences().selected).toEqual({})
    expect(events).toHaveLength(1)
    expect(events[0].question?.options.map(option=>option.label)).toEqual(['opening-studio · 线稿服务','稍后选择'])
    await expect(dispatch('canvas.scene',scopedCanvasParams(scope,'canvas.scene',{request}),context)).rejects.toThrow('等待用户回答')
  } finally { release() }
  const card=events[0].question!
  const reply=beginCanvasAssistantTurn({...scope,message:agent==='hermes' ? '线稿服务' : '关于“'+card.prompt+'”：'+card.options[0].value})
  try { expect(getShotBlockingModelPreferences().selected).toEqual({initial:{vendor:'opening-studio',modelKey:'shared/model'}}) }
  finally { reply() }
  const next={...scope,projectId:'project-b',canvasId:'02'}
  const finish=beginCanvasAssistantTurn({...next,message:'做下一场的站位图'},event=>events.push(event))
  try {
    const list=await dispatch('models.list',scopedCanvasParams(next,'models.list',{}),context)
    expect(list).toMatchObject({shotBlockingModelPreferences:{selected:{initial:{vendor:'opening-studio',modelKey:'shared/model'}},unavailable:{}}})
    setModelCatalogModelsEnabled([{vendorKey:'opening-studio',modelKey:'shared/model',enabled:false}])
    await expect(dispatch('canvas.scene',scopedCanvasParams(next,'canvas.scene',{request}),context)).rejects.toThrow('当前没有可用于首图的模型')
    expect(getShotBlockingModelPreferences().unavailable.initial?.vendor).toBe('opening-studio')
    expect(context.runTask).not.toHaveBeenCalled()
    expect(context.makeGateway).not.toHaveBeenCalled()
  } finally {finish()}
})
