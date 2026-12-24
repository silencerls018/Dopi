import { expect, it, vi } from 'vitest'
import { NATIVE_CANVAS_AGENTS } from '../../shared/nativeCanvas'
import { canvasFocus } from '../../shared/canvasFocus'
import { parseNativeCanvasRequest } from './ipc'

vi.mock('electron', () => ({ ipcMain: {}, BrowserWindow:{}, dialog:{} }))
const payload = { requestId:'test', projectId:'p', canvasId:'c', threadId:'t', message:'看看这张图',
  model:'test', skillIds:[], selectedNodeIds:['n'], canvasFocus:canvasFocus({
    nodes:[{id:'n',kind:'image',title:'邀请函',result:{id:'r',type:'image',url:'file:///local.png'}}],edges:[],
  },['n'],'wire') }

it.each(NATIVE_CANVAS_AGENTS)('passes scoped focus through %s IPC without changing the user request', agent => {
  const input={...payload,agent}
  const parsed=parseNativeCanvasRequest(input)
  expect(parsed.message).toBe(payload.message)
  expect(parsed.canvasFocus?.nodes[0]).toMatchObject({nodeId:'n',resultId:'r'})
  expect(JSON.stringify(parsed)).not.toContain('local.png')
  for (const change of [{selectedNodeIds:['other']},{assetFeedback:'history'},{assetFeedback:'cardGenerate'},{draftToken:'draft'}])
    expect(parseNativeCanvasRequest({...input,...change}).canvasFocus).toBeUndefined()
})
