import { expect, it } from 'vitest'
import { canvasFocus, parseCanvasFocus, selectedCanvasNodes } from './canvasFocus'
import { canvasTaskHint } from './canvasTaskHint'
import { readCanvas, type CanvasSnapshot } from '../capabilityCore/canvasGraph'
import { canvasReadView } from '../capabilityCore/canvasReadView'

const node = (id: string) => ({ id, title: id, kind: 'image', position: { x: 0, y: 0 } })
function graph(): CanvasSnapshot {
  return { nodes: [
    { ...node('art'), locked: true, title: '', status: 'success', prompt: '原词拒绝泄露',
      result: { type: 'image', id: 'r2', url: 'file:///selected.png' },
      history: [{ type: 'image', id: 'r1', url: 'file:///old.png' }, { id: 'r2', url: 'file:///selected.png' }] },
    { ...node('use'), references: ['file:///other.png', 'file:///selected.png'], meta: { assetId: 'invite', extra: 'private' } },
    { ...node('old'), references: ['file:///old.png'] },
    { ...node('input'), title: 'file:///hidden.png' }, node('unrelated'),
  ], edges: [{id: 'e', source: 'input', target: 'art', mode: 'first_frame'}] }
}

it('identifies the selected version, the exact ordered reference and an older dependency without leaking source material', () => {
  const g = graph()
  const context = canvasFocus(g, ['art'], 'wire')!
  expect(context.nodes[0]).toMatchObject({ nodeId: 'art', resultId: 'r2', hasResult: true, locked: true, hasPrompt: true })
  expect(context.totalLinks).toBe(3)
  expect(context.links[0]).toMatchObject({ from: 'art', to: 'use', slot: 2, resultId: 'r2', other: {assetId:'invite'} })
  expect(context.links).toContainEqual(expect.objectContaining({ from: 'art', to: 'old', resultId: 'r1', historical: true }))
  expect(context.links).toContainEqual(expect.objectContaining({ from: 'input', to: 'art', mode:'first_frame' }))
  expect(JSON.stringify(context)).not.toMatch(/\.png|原词拒绝泄露|private|unrelated/)
  expect(canvasFocus(g, ['use'], 'selection')).toMatchObject({ nodes: [{ hasResult: false, assetId: 'invite' }],
    links: [{ from: 'art', to: 'use', resultId: 'r2' }] })
  expect(canvasFocus(g, ['old'], 'receipt')?.links[0]).toMatchObject({ resultId: 'r1', historical: true })
  expect(canvasFocus(g, [], 'selection')).toBeUndefined()
  expect(selectedCanvasNodes(g.nodes, ['old','art']).map(n=>n.id)).toEqual(['old','art'])
})

it('distinguishes an unusable download and strips unsupported IPC keys, stale selections and unrelated links', () => {
  const g = graph()
  g.nodes[0].result = { type:'image', id:'r3', url:'https://unavailable', downloadStatus:'failed' }
  const context = canvasFocus(g, ['art'], 'selection')!
  expect(context.nodes[0]).toMatchObject({hasResult:false, downloadFailed:true})
  expect(parseCanvasFocus({ ...context, secret: 'hidden' }, ['art'])).toEqual(context)
  expect(parseCanvasFocus(context, ['use'])).toBeUndefined()
  expect(parseCanvasFocus({ ...context, links: [{ ...context.links[0], from:'elsewhere',to:'other' }] }, ['art'])).toBeUndefined()
  expect(parseCanvasFocus({ ...context, nodes:Array(8).fill(context.nodes[0]) }, ['art'])).toBeUndefined()
  const tainted = { ...context, nodes: [{ ...context.nodes[0], title:'file:///fake/path.png', group:' C:/secret', status:'https://p' }] }
  expect(parseCanvasFocus(tainted, ['art'])?.nodes[0]).toMatchObject({title:'',group:'',status:''})
})

it('keeps exact relation pages moving for large escaped metadata and lets the prompt resume independently', () => {
  const a='a'.repeat(200), b='b'.repeat(200), title='"'.repeat(96)
  const g: CanvasSnapshot = { nodes: [
    { ...node(a), title, meta:{assetId:'x'.repeat(300)}, categoryId:'y'.repeat(300), prompt:'\n词'.repeat(4000),
      result:{id:'v'.repeat(300),type:'image',url:'image'} },
    { ...node(b), title, references:['image'],meta:{assetId:'k'.repeat(300)} },
  ], edges:[] }
  const canvas=readCanvas(g,a)
  const first=canvasReadView(canvas,{nodeId:a})
  if (!('links' in first)) throw new Error('Missing exact node')
  expect(first.links?.[0]).toMatchObject({from:a,to:b,slot:1})
  expect(first.nextEdgeOffset).toBeNull()
  expect(JSON.stringify(first).length).toBeLessThan(6000)
  expect(first.nextOffset).toBeGreaterThan(0)
  const second=canvasReadView(canvas,{nodeId:a,version:first.version,promptOffset:first.nextOffset})
  expect(second).not.toHaveProperty('links')
  expect(second).toMatchObject({promptOffset:first.nextOffset})
  expect(()=>canvasReadView(canvas,{nodeId:a,edgeOffset:2})).toThrow('分页')
})

it('bounds the send-time sample and pages every direct relation on exact reads, including a late card', () => {
  const g = graph()
  g.nodes = [g.nodes[0], ...Array.from({length:266},(_,i) => ({ ...node('v'+i), title: '大'.repeat(350),
    references:['file:///selected.png'], meta:i===265 ? { assetId:'late-card' } : {} }))]
  g.edges = []
  const context = canvasFocus(g, ['art'], 'wire')!
  expect(context.links[0].other.assetId).toBe('late-card')
  const full = canvasFocus(g, g.nodes.map(n=>n.id), 'selection')!
  expect(full.partial).toBe(true)
  expect(JSON.stringify(full).length).toBeLessThanOrEqual(3400)
  const related: string[] = []
  let offset: number|null = 0
  while (offset !== null) {
    const view = canvasReadView(readCanvas(g,'art',offset), {nodeId:'art',edgeOffset:offset})
    if (!('links' in view) || !view.links?.length) throw new Error('No related nodes')
    expect(view).toMatchObject({status:'success',resultId:'r2',resultType:'image',locked:true,hasResult:true,totalLinks:266})
    related.push(...view.links.map(l=>l.to))
    expect(view.nextEdgeOffset === null || view.nextEdgeOffset! > offset).toBe(true)
    offset = view.nextEdgeOffset ?? null
  }
  expect(related).toEqual(g.nodes.slice(1).map(n=>n.id))
})

it('shortlists only one relevant method, leaving discussion, exclusions and manually named skills alone', () => {
  expect(canvasTaskHint('帮我画一张角色三视图')).toContain('character-reference')
  expect(canvasTaskHint('拆成分镜表')).toContain('video-segments')
  expect(canvasTaskHint('帮我做分镜关键帧')).toContain('storyboard-keyframes')
  expect(canvasTaskHint('帮我做场景三视图')).toContain('scene-reference')
  for (const message of ['快速写视频提示词', '速推剧', '速推，写一组视频提示词', '请写一个剧本', '帮我续写剧本', '改写这个剧本'])
    expect(canvasTaskHint(message)).toBeUndefined()
  expect(canvasTaskHint('改资产库邀请函的原词')).toContain('read_card')
  for (const msg of ['你好','怎么画角色三视图？','不要写剧本','用我的 Skill 写剧本','制作角色三视图和场景设定图'])
    expect(canvasTaskHint(msg)).toBeUndefined()
})
