import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'
import { waitCanvasConnection } from './helpers/canvasConnection.mjs'

await withProductionFixture('tests/ux/canvas-native-assistant.fixture.tsx', 'canvas-generation-followup', async (page, { base }) => {
  const input=page.getByRole('textbox',{name:'画布助手输入'})
  const send=page.getByRole('button',{name:'发送',exact:true})
  const task={projectId:'native-fixture',canvasId:'canvas-one',nodeId:'picture',taskId:'generation-123'}
  const recoverable = () => page.evaluate(task => {
    nativeCanvasFixture.seedCanvas([{id:task.nodeId,kind:'image',title:'邀请函',status:'recoverable',
      meta:{capabilityGenerationId:task.taskId},position:{x:0,y:0}}],[])
    nativeCanvasFixture.selectNodes([])
  },task)
  for(const key of ['hermesRequests','requests']) {
    await page.goto(base+'?receipts=1')
    await input.waitFor()
    if(key==='requests') {
      const picker=page.getByRole('button',{name:'选择本机智能体',exact:true})
      await picker.click()
      const dialog=page.getByRole('dialog',{name:'选择本机智能体'})
      if(!await dialog.isVisible()) await picker.click()
      await dialog.getByRole('button',{name:'WorkBuddy',exact:true}).click()
      await waitCanvasConnection(page,'本机 WorkBuddy 已连接')
    }
    async function ask(text) {
      await input.fill(text)
      await send.click()
      await page.waitForFunction(key=>nativeCanvasAudit[key].length===1,key,{timeout:5000})
      return page.evaluate(key=>nativeCanvasAudit[key][0],key)
    }
    await ask('请生成一张图片')
    await recoverable()
    await page.evaluate(({task,key})=>{
      const event={type:'canvas-activity',activity:{id:key+'-task',toolName:'oxlyc_generate',label:'生成',
        status:'done',message:'原任务已受理',pendingGeneration:task}}
      const text='已经生成了图片。'
      if(key==='requests') {
        nativeCanvasFixture.emit(event)
        nativeCanvasFixture.emit({type:'result',result:{text}})
      } else {
        nativeCanvasFixture.emitHermes(event)
        nativeCanvasFixture.finishHermes(text)
      }
    }, {task,key})
    await page.getByText(/原任务还没有画布交付回执/u).last().waitFor({timeout:5000})
    await page.waitForFunction(key=>sessionStorage.getItem('receipt-conversations')?.includes(key+'-task'),key,{timeout:5000})
    await page.reload()
    await page.getByText(/原任务还没有画布交付回执/u).last().waitFor({timeout:5000})
    await recoverable()
    const request=await ask('生成好了吗？')
    const context=key==='requests' ? request : JSON.parse(request.canvasTurnContext.split('\n').find(line=>line.startsWith('{')&&line.includes('canvasFocus')))
    assert.deepEqual(context.selectedNodeIds,[task.nodeId])
    assert.equal(context.canvasFocus.source,'receipt')
    assert.equal(context.canvasFocus.nodes[0].taskId,task.taskId)
    await page.evaluate(key=>{
      const event={type:'canvas-activity',activity:{id:'stalled',toolName:'canvas.stalled',kind:'notice',label:'停止重复',
        status:'error',message:'相同操作连续多次没有进展，已停止重复尝试。'}}
      if(key==='requests') nativeCanvasFixture.emit(event)
      else nativeCanvasFixture.emitHermes(event)
    },key)
    await send.waitFor({timeout:5000})
    if(key==='requests') assert.equal(await page.evaluate(()=>nativeCanvasAudit.cancelled.length),1)
    console.log('PASS',key,'preserves pending receipt across reload, corrects unverified completion, binds the original task and stops a stalled turn')
  }
})
