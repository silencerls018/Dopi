import { describe, it, expect } from 'vitest'
import { readTapnowProgress, readTapnowQuote, readTapnowTicket, tapnowPayload } from './tapnowProtocol'

const ticket = {project_id: 'test-canvas', node_ids: ['a','b']}
const first = {node_id: 'a', status: 'done', media_type: 'image', media_url: 'https://cdn.example/a.png'}
const second = {node_id: 'b', status: 'done', media_type: 'image', media_urls: ['https://cdn.example/b.png','https://cdn.example/c.png']}
const quote = {status: 'quoted', estimated_tapies: 2, balance_covers: true, would_submit: true}
describe('TapNow MCP responses', () => {
  it('reads JSON text and prefers structured replies', () => {
    const text = {type:'text' as const,text: JSON.stringify(quote)}
    expect(readTapnowQuote(tapnowPayload({content:[text]}))).toBe(2)
    expect(readTapnowQuote(tapnowPayload({content:[text],structuredContent:{...quote,estimated_tapies:0}}))).toBe(0)
  })
  it.each([{estimated_tapies: -1},{estimated_tapies: Infinity},{estimated_tapies:'2'}, {would_submit:false},
    {balance_covers:false},{would_submit:undefined},{balance_covers:undefined}])('refuses incomplete or negative quotes %s', change => {
    expect(()=>readTapnowQuote({...quote,...change})).toThrow()
  })
  it('does not pass through potentially sensitive tool errors',()=>{
    expect(()=>tapnowPayload({isError:true,content:[{type:'text',text:'invalid request with private value'}]})).toThrow(/参数/)
    expect(()=>tapnowPayload({isError:true,content:[{type:'text',text:'invalid request with private value'}]})).not.toThrow(/private value/)
  })
  it('only accepts project and node tickets, never billing task IDs',()=>{
    expect(()=>readTapnowTicket({project_id:'test',task_id:'ledger'})).toThrow()
    expect(()=>readTapnowTicket({...ticket,node_ids:['a','a']})).toThrow()
    expect(readTapnowTicket({...ticket,task_id:'ledger'})).toEqual(ticket)
  })
  it('collects candidates in ticket order and waits for every node',()=>{
    expect(readTapnowProgress({items:[first]},ticket,'image').pending).toBe(true)
    expect(readTapnowProgress({items:[first,{node_id:'b',status:'generating'}]},ticket,'image').pending).toBe(true)
    expect(readTapnowProgress({items:[second,first]},ticket,'image')).toEqual({pending:false, outputs:[first.media_url,...second.media_urls],errors:[]})
  })
  it('keeps successful items when one node fails',()=>{
    const result=readTapnowProgress({items:[first,{node_id:'b',status:'failed',reason:'moderation'}]},ticket,'image')
    expect(result.outputs).toEqual([first.media_url])
    expect(result.pending).toBe(false)
    expect(result.errors[0]).toMatch(/审核/)
  })
  it.each([{node_id:'foreign'},{project_id:'other'},{media_type:'audio'},{media_url:'file:///private'},{status:'unrecognized'}])('rejects wrong tasks and outputs %s',change=>{
    expect(()=>readTapnowProgress({items:[{...first,...change}]},ticket,'image')).toThrow()
  })
})
