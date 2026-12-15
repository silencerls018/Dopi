import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect,it } from 'vitest'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'
import { ShotBlockingPlanNotice } from './ShotBlockingPlanNotice'
import { sanitizeShotBlockingChatPlan } from '../../../../electron/shared/shotBlockingChatPlan'
import { applyCanvasChatActivity } from '../agent/canvasChatMessages'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { ShotBlockingChatPlan } from '../../../../electron/shared/shotBlockingChatPlan'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'

it('keeps the actual initial, edit and free reuse plan visible in one chat notice outside the operation details', () => {
  const scope = {projectId:'p',canvasId:'origin'}
  const base:WorkbenchAiMessage = {id:'reply',role:'assistant',content:''}
  const plan:ShotBlockingChatPlan = {canvasId:'destination',scene:'05A',rows:[
    {imageId:'a',videoTitle:'N13 门口',mode:'initial',state:'planned',vendor:'sixhome',vendorLabel:'自定义影像入口',modelKey:'sun',modelLabel:'GPT Sunburst'},
    {imageId:'b',videoTitle:'N14 靠近',sourceTitle:'N13 门口',mode:'edit',state:'waiting',vendor:'special',modelKey:'edit-id',modelLabel:'用户选定的改图模型'},
    {imageId:'c',videoTitle:'N15 静止',sourceTitle:'N14 靠近',mode:'reuse',state:'available'},
  ]}
  const event:CanvasChatActivity = {id:'scene-card',status:'done',kind:'notice',toolName:'oxlyc_generate',label:'站位图生成计划',shotBlockingPlan:plan}
  const staged = applyCanvasChatActivity(base,event,scope)
  const updated = applyCanvasChatActivity(staged,{...event,shotBlockingPlan:{...plan,rows:[{...plan.rows[0],state:'authorized'},...plan.rows.slice(1)]}},scope)
  const restored = JSON.parse(JSON.stringify(updated)) as WorkbenchAiMessage
  const html = renderToStaticMarkup(<CanvasAssistantMessage {...scope} message={restored}/>)
  expect(html.match(/role="note"/g)).toHaveLength(1)
  const section = html.match(/<section[^>]+role="note"[^>]*>[\s\S]+?<\/section>/)?.[0]
  expect(section).toContain('站位图生成计划')
  expect(section).toMatch(/N13 门口[\s\S]*首图[\s\S]*自定义影像入口 · GPT Sunburst[\s\S]*已授权提交/)
  expect(section).toMatch(/N14 靠近[\s\S]*垫图改图 · N13 门口[\s\S]*special · 用户选定的改图模型[\s\S]*待前镜出图/)
  expect(section).toMatch(/N15 静止[\s\S]*免费复用 · N14 靠近 · 已复用/)
  expect(section).toContain('发送站位图指令前，可点「选站位图模型」')
  expect(html).not.toMatch(/<details\b[^>]*>(?:(?!<\/details>)[\s\S])*role="note"/)
})
it('shows a first-time edit as unselected, a saved non-default provider by name, and a disabled selection as requiring replacement',()=>{
  const rows:ShotBlockingChatPlan['rows']=[{imageId:'a',videoTitle:'N13',mode:'initial',state:'planned'}]
  const base={canvasId:'c',rows}
  const old=sanitizeShotBlockingChatPlan({...base,defaultEditModel:'旧推荐，未曾选择'})!
  expect(renderToStaticMarkup(<ShotBlockingPlanNotice plan={old}/>)).toContain('首次改图时再选择模型')
  expect(renderToStaticMarkup(<ShotBlockingPlanNotice plan={old}/>)).not.toContain('旧推荐')
  const preference={vendor:'studio',modelKey:'edit-v2',modelLabel:'自选工作室模型'}
  const saved={...base,savedEditModel:preference}
  expect(renderToStaticMarkup(<ShotBlockingPlanNotice plan={saved}/>)).toContain('已保存的改图模型为 studio · 自选工作室模型。')
  const renamed={...base,savedEditModel:{...preference,vendorLabel:'改名后的工作室'}}
  expect(renderToStaticMarkup(<ShotBlockingPlanNotice plan={renamed}/>)).toContain('改名后的工作室 · 自选工作室模型')
  const unavailable={...base,savedEditModel:{...preference,unavailable:true as const}}
  const unavailableNotice=renderToStaticMarkup(<ShotBlockingPlanNotice plan={unavailable}/>)
  expect(unavailableNotice).toContain('现已不可用')
  expect(unavailableNotice).not.toContain('自选工作室模型')
})
