import { expect, it } from 'vitest'
import type { CanvasNode, CanvasSnapshot } from './canvasGraph'
import type { SpendConfirmInfo } from './gateway'
import { assertAssistantShotSpend, describeShotSpend } from './shotBlockingSpend'

const video=(id:string):CanvasNode=>({id,title:id+'｜听证室',kind:'video',position:{x:0,y:0}})
const diagram=(id:string, meta:Record<string,unknown>={}):CanvasNode=>({
  id:'img-'+id,title:'站位',kind:'image',position:{x:0,y:0},
  meta:{blockingForVideoNodeId:id,sceneDraftKey:'shot-blocking:'+id,...meta},
})
const scene:CanvasSnapshot={nodes:[video('N06'),video('N04'),diagram('N06'),diagram('N04',{blockingBaseImageNodeId:'img-N06',blockingBaseResultId:'frame-N06'})],edges:[]}
const baseRequest={projectId:'project',intent:'image',vendor:'sixhome',prompt:'位置变化'}
const first:SpendConfirmInfo={...baseRequest,nodeId:'img-N06',modelKey:'sunburst',
  shotBlocking:describeShotSpend(scene.nodes,'N06','GPT Image 2.5 Sunburst')}
const edit:SpendConfirmInfo={...baseRequest,nodeId:'img-N04',modelKey:'gemini-3.0',
  shotBlocking:describeShotSpend(scene.nodes,'N04','Nano Banana Pro',{imageId:'img-N06'})}

it('identifies the actual model and source shot, and can resume an older first image with dependent drafts',()=>{
  expect(first.shotBlocking).toMatchObject({mode:'initial',videoTitle:'N06｜听证室',modelLabel:'GPT Image 2.5 Sunburst'})
  expect(edit.shotBlocking).toMatchObject({mode:'edit',videoTitle:'N04｜听证室',modelLabel:'Nano Banana Pro',sourceTitle:'N06｜听证室'})
  expect(()=>assertAssistantShotSpend(scene,first)).not.toThrow()
  expect(()=>assertAssistantShotSpend(scene,edit)).not.toThrow()
})

it('requires the actual named base before spending and respects the model shown on the node',()=>{
  expect(()=>assertAssistantShotSpend(scene,{...edit,shotBlocking:describeShotSpend(scene.nodes,'N04','Sunburst')})).toThrow('实际底图')
  const node=diagram('N04',{modelVendor:'chosen-vendor',modelKey:'chosen-model',blockingBaseImageNodeId:'img-N06'})
  const graph={...scene,nodes:[...scene.nodes.filter(n=>n.id!==node.id),node]}
  expect(()=>assertAssistantShotSpend(graph,edit)).toThrow('模型')
  expect(()=>assertAssistantShotSpend(graph,{...edit,vendor:'chosen-vendor',modelKey:'chosen-model'})).not.toThrow()
})

it('permits independent settings and leaves ordinary image requests alone',()=>{
  const graph={...scene,nodes:[...scene.nodes,video('V'),diagram('V',{shotBlockingNewSpace:'室外停车场'})]}
  const explicit={...first,nodeId:'img-V',shotBlocking:describeShotSpend(graph.nodes,'V','自选模型')}
  expect(()=>assertAssistantShotSpend(graph,explicit)).not.toThrow()
  expect(()=>assertAssistantShotSpend(graph,{...explicit,shotBlocking:undefined})).not.toThrow()
})
