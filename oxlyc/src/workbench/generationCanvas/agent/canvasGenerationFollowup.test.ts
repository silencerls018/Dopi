import { expect, it } from 'vitest'
import { generationFollowup } from '../../../../electron/shared/canvasGenerationFollowup'
import { sanitizeCanvasChatActivities } from '../../../../electron/shared/canvasChat'
import { canvasFocus } from '../../../../electron/shared/canvasFocus'
import { canvasTaskHint } from '../../../../electron/shared/canvasTaskHint'
import { canvasChatReceipt } from '../../../../electron/capabilityCore/canvasChatReceipts'
import { assertCanvasAssistantAction, beginCanvasAssistantTurn, scopedCanvasParams } from '../../../../electron/capabilityCore/canvasAssistantScope'
import { continuedNodeTargets, type TaskInput } from './canvasTaskHistory'
import { verifiedTaskReply } from './canvasTaskOutcome'

const scope = { projectId:'p', canvasId:'c' }
const taskId = 'generation-0101'
const original = { nodeId:'n', taskId, targetCanvasId:'c', providerTask:{id:'remote-order'} }
const result = { ...original, delivery:{status:'generating'}, instruction:'继续查询原任务' }
const pending = { id:'m', toolName:'oxlyc_generate', label:'生成', ...canvasChatReceipt(scope,'generate',{},result) }
function turn(events:unknown[], text='生成好了吗？'): TaskInput {
  return { ...scope, selected:[], text,
    nodes:[{id:'n', kind:'image', title:'邀请函',meta:{capabilityGenerationId:taskId}}] as TaskInput['nodes'],
    history:[{id:'user', role:'user', content:'生成邀请函', canvasRequest:{canvasId:'c'}},
      {id:'assistant', role:'assistant', status:'done', content:'',canvasActivity:sanitizeCanvasChatActivities(events)}] }
}

it('remembers only a unique local generation receipt, including after a status query', () => {
  const query = {id:'s', toolName:'oxlyc_generation_task', label:'查询',
    ...canvasChatReceipt(scope,'generation.task',{action:'check'},{...original,status:'delivery_pending'})}
  for(const entry of [pending,query]) {
    const input=turn([{...pending,id:'cost',kind:'notice'},entry])
    expect(JSON.stringify(input.history)).not.toContain('remote-order')
    const selected=continuedNodeTargets(input)
    expect(selected).toEqual(['n'])
    const focus=canvasFocus({nodes:input.nodes,edges:[]},selected,'receipt')
    expect(focus?.nodes[0].taskId).toBe(taskId)
    expect(canvasTaskHint(input.text,focus)).toContain('oxlyc_generation_task')
    expect(continuedNodeTargets({...input,text:'帮我找回原任务'})).toEqual(['n'])
    expect(continuedNodeTargets({...input,projectId:'other'})).toEqual([])
    expect(continuedNodeTargets({...input,canvasId:'other'})).toEqual([])
    expect(continuedNodeTargets({...input,selected:['other']})).toEqual([])
    expect(continuedNodeTargets({...input,nodes:[]})).toEqual([])
    expect(continuedNodeTargets({...input,nodes:[{...input.nodes[0],meta:{capabilityGenerationId:'generation-new'}}]})).toEqual([])
    expect(verifiedTaskReply({request:'生成邀请函',reply:'已经生成了图片。',events:[entry]})).not.toBe('已经生成了图片。')
  }
  expect(continuedNodeTargets(turn([pending, {...query, pendingGeneration:{...scope,taskId:'generation-other', nodeId:'other'}}]))).toEqual([])
  expect(continuedNodeTargets(turn([{...pending,pendingGeneration:{...scope,taskId:'file:///bad',nodeId:'n'}}]))).toEqual([])
})

it('prevents generating or writing during an ordinary progress query, even with a selected node', () => {
  for (const message of ['进度','生成好了吗？','还要多久','查一下上次任务的状态','查询原任务']) {
    expect(generationFollowup(message)).toBe('status')
    const chat={...scope,message,selectedNodeIds:['n']}
    const close=beginCanvasAssistantTurn(chat)
    try {
      const call=(method:string,action?:string)=>assertCanvasAssistantAction(scopedCanvasParams(chat,method,{nodeId:'n',action}),method)
      expect(()=>call('generation.task','check')).not.toThrow()
      expect(()=>call('generation.task','deliver')).toThrow('原任务')
      expect(()=>call('generate')).toThrow('原任务')
    } finally {close()}
  }
  expect(generationFollowup('帮我找回原任务')).toBe('recover')
  expect(generationFollowup('把原结果补交到原节点')).toBe('recover')
  for (const text of ['继续生成第二张','重新生成','怎么恢复？','帮我恢复','不要生成','查进度并改标题']) expect(generationFollowup(text)).toBeUndefined()
})
