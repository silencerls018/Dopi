import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import { Notifications } from '@mantine/notifications'
import '@mantine/notifications/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import '../../src/workbench/generationCanvas/nodes/nodeInlineComposer.css'
import i18n from '../../src/i18n'
import NodeGenerationComposer from '../../src/workbench/generationCanvas/nodes/NodeGenerationComposer'
import { BatchPlanOverlay } from '../../src/workbench/generationCanvas/components/BatchPlanOverlay'
import { useGenerationCanvasStore as graph } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore as project } from '../../src/workbench/project/projectCanvasStore'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { PreviewRequest } from '../../electron/media/previewCacheContract'
import type { GenerationCanvasNode, GenerationCanvasSnapshot } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { preloadModelOptions } from '../../src/config/modelCatalogCache'

type Scenario = {projectId:string;nodeId:string;canvas:{id:string;name:string;snapshot:GenerationCanvasSnapshot}}
const scenario = await (await fetch('/scenario.json')).json() as Scenario
const audit = {grants:[] as unknown[],runs:[] as unknown[]}
window.oxlycDesktop = {
  tasks:{grantSpend:async (input:unknown)=>{ audit.grants.push(input); return {grantId:'fixture-only'} },
    run:async (input:unknown)=>{audit.runs.push(input); return {id:'fixture-only',status:'succeeded',assets:[{type:'video',url:'https://fixture.invalid/video.mp4'}]} }},
  modelCatalog:{listVendors:async()=>[{key:'sixhome',name:'6home',enabled:true,hasApiKey:true}],
    listModels:async()=>[
      {modelKey:'seedance-2.5',vendorKey:'sixhome',kind:'video',enabled:true,labelZh:'Seedance 2.5',meta:{archetypeId:'sixhome-video'}},
      {modelKey:'seedance-2.0-standard',vendorKey:'sixhome',kind:'video',enabled:true,labelZh:'Seedance 2.0 Standard',meta:{archetypeId:'sixhome-video'}},
      {modelKey:'veo-3.1',vendorKey:'sixhome',kind:'video',enabled:true,labelZh:'Veo 3.1',meta:{archetypeId:'sixhome-video'}},
    ],
    listMappingsAsync:async()=>[],health:async()=>({ok:true,issues:[],byKind:[],counts:{}})},
  projects:{list:async()=>[]},assets:{list:async()=>({items:[]})},
  previewCache:{lookup:async(requests:PreviewRequest[])=>requests.map(r=>({url:'/thumbnail/'+encodeURIComponent(r.url)+'.png'}))},
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
await preloadModelOptions('video')
project.setState({projectId:scenario.projectId,activeCanvasId:scenario.canvas.id,
  canvases:[{...scenario.canvas,createdAt:0,updatedAt:0}]})
graph.getState().restoreSnapshot(scenario.canvas.snapshot)
const node = () => graph.getState().nodes.find(n=>n.id===scenario.nodeId)!
Object.assign(window,{audit, fixtureNode:()=>({status:node().status,error:node().error}),
  fixtureEdges:()=>graph.getState().edges.filter(edge=>edge.target===scenario.nodeId),
  clearReferences:()=>graph.getState().updateNode(scenario.nodeId,{prompt:'[素材引用]\n[正文]\n镜头向前。',
    meta:{...node().meta,shotBlockingReferenceMentions:false,videoAssetBindings:[]}})})
function App() {
  const target=graph(state=>state.nodes.find(n=>n.id===scenario.nodeId)!) as GenerationCanvasNode
  const width=Number(target.meta?.inlineComposerWidth) || 520
  return <MantineProvider><main className="generation-canvas-v2__main" style={{position:'absolute',inset:0}}>
    <div className="generation-canvas-v2__stage" style={{position:'absolute',inset:0}}>
      <article className="node-inline-composer" style={{position:'relative',margin:'80px auto',width}}>
        <NodeGenerationComposer inline node={target} visualSize={{width,height:180}} />
      </article>
    </div>
    <BatchPlanOverlay />
    <Notifications position="top-right" />
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App/>)
