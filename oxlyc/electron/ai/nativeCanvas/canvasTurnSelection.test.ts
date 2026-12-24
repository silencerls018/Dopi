import { expect, it, vi } from 'vitest'
import { selectionTool, verifiedSelection } from '../../shared/canvasTurnSelection'
import { canvasSelectionContext } from './taskGuidance'
import { withCanvasDirectory } from './canvasDirectory'
import type { CanvasMcpResult } from './mcpClient'
import { beginCanvasAssistantTurn, hermesDirectoryOptions } from '../../capabilityCore/canvasAssistantScope'

const text = (reply: CanvasMcpResult) => reply.content![0].text!
const read = 'oxlyc_read_canvas'
it('isolates Hermes selection paging and repetition guards by live turn', () => {
  const context = { projectId:'p', canvasId:'c', threadId:'focus', attachmentReader:'hermes' as const }
  const ids = Array.from({length:80},(_,i)=>'n-'+i)
  const release = beginCanvasAssistantTurn({...context,agent:'hermes',selectedNodeIds:ids})
  const first = hermesDirectoryOptions(context)
  try {
    expect(first?.selectedNodeIds).toEqual(ids)
    expect(hermesDirectoryOptions(context)?.guard).toBe(first?.guard)
    expect(hermesDirectoryOptions({...context,turnLease:'expired'})).toBeUndefined()
    expect(hermesDirectoryOptions({...context,canvasId:'other'})).toBeUndefined()
  } finally { release() }
  expect(hermesDirectoryOptions(context)).toBeUndefined()
  const close = beginCanvasAssistantTurn({...context,agent:'hermes'})
  try {
    expect(hermesDirectoryOptions(context)?.selectedNodeIds).toBeUndefined()
    expect(hermesDirectoryOptions(context)?.guard).not.toBe(first?.guard)
  } finally { close() }
})

const source = (call = vi.fn(async () => ({content:[{type:'text',text:'result'}]}))) => ({
  listTools: async () => [read,'oxlyc_drama_analysis','oxlyc_generation_task','oxlyc_edit_canvas'].map(name => ({name,inputSchema:{}})),
  callTool:call,
})
it('recovers the entire frozen selection from the same directory without growing model input', async () => {
  const ids = Array.from({length:20000}, (_,i) => 'node-'+i)
  const origin = [...ids]
  const scoped = source()
  const client = withCanvasDirectory(scoped,{ selectedNodeIds:ids })
  ids.reverse()
  expect(canvasSelectionContext(origin)).not.toContain('node-19999')
  expect(canvasSelectionContext(origin)).toContain(selectionTool)
  expect(canvasSelectionContext(['a'])).toContain('["a"]')
  expect(text(await client.callTool('oxlyc_canvas_directory',{}))).toContain(selectionTool)
  const readPage = (offset:number) => client.callTool('oxlyc_canvas_run',{ name:selectionTool, arguments:{offset} })
  const result:string[] = []
  let offset:number|null=0
  do {
    const reply = JSON.parse(text(await readPage(offset)))
    expect(reply.total).toEqual(ids.length)
    result.push(...reply.selectedNodeIds)
    offset = reply.nextOffset
  } while (offset!==null)
  expect(result).toEqual(origin)
  expect((await readPage(20000)).isError).toBe(true)
  expect(scoped.callTool).not.toHaveBeenCalled()
  for(const opts of [{},{selectedNodeIds:ids,feedback:'history' as const}]) {
    const other=withCanvasDirectory(source(),opts)
    expect((await other.callTool('oxlyc_canvas_run',{name:selectionTool,arguments:{}})).isError).toBe(true)
  }
  expect(verifiedSelection(['a','b','a'])).toEqual(['a','b'])
  expect(()=>verifiedSelection(['a',42])).toThrow()
  expect(()=>verifiedSelection([...ids,'more'])).toThrow()
})

it('halts identical non-progressing reads while allowing new pages and resumed tasks', async () => {
  const notify=vi.fn(), scoped=source()
  const client=withCanvasDirectory(scoped,{ onStalled:notify })
  const run=(name:string,args:object={})=>client.callTool('oxlyc_canvas_run',{name,arguments:args})
  for(let i=0;i<3;i++) await run(read)
  expect(text(await run(read))).toContain('repeated_call')
  expect(notify).not.toHaveBeenCalled()
  expect(text(await run(read))).toContain('repeated_call')
  expect(notify).toHaveBeenCalledWith(expect.objectContaining({toolName:'canvas.stalled'}))
  expect(scoped.callTool).toHaveBeenCalledTimes(3)
  for(let i=1;i<10;i++) {
    expect(text(await run(read,{offset:i}))).toBe('result')
    expect(text(await run('oxlyc_generation_task',{action:'status'}))).toBe('result')
  }
  for(let i=0;i<7;i++) expect(text(await run('oxlyc_edit_canvas'))).toBe('result')
  for(let i=0;i<7;i++) expect(text(await run('oxlyc_drama_analysis',{action:'status'}))).toBe('result')
  for(let i=0;i<7;i++){
    scoped.callTool.mockResolvedValueOnce({content:[{type:'text',text:'v'+i}]})
    expect(text(await run(read))).toBe('v'+i)
  }
  expect(notify).toHaveBeenCalledTimes(1)
})

it('stops a repeated invalid call before re-dispatching it',async()=>{
  const notify=vi.fn()
  const client=withCanvasDirectory(source(),{onStalled:notify})
  for(let i=0;i<6;i++) await client.callTool('oxlyc_canvas_run',{name:read,arguments:'not JSON'})
  expect(notify).toHaveBeenCalledTimes(1)
})

it('allows corrected arguments and shares the counter across valid direct and wrapped calls', async () => {
  const scoped=source()
  const client=withCanvasDirectory(scoped,{continuationTaskId:'abc'})
  const input={name:read,arguments:{nodeId:'art'}}
  for(let i=0;i<3;i++) expect((await client.callTool('oxlyc_canvas_run',{...input,invalid:true})).isError).toBe(true)
  expect(text(await client.callTool('oxlyc_canvas_run',input))).toBe('result')
  const name='oxlyc_drama_analysis', args={action:'next', taskId:'abc'}
  await client.callTool(name,args)
  await client.callTool('oxlyc_canvas_run',{name,arguments:args})
  await client.callTool('oxlyc_canvas_run',{name,arguments:JSON.stringify(args)})
  expect(text(await client.callTool(name,args))).toContain('repeated_call')
  expect(scoped.callTool).toHaveBeenCalledTimes(4)
})
