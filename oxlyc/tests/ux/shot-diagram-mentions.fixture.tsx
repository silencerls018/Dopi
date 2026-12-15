import React from 'react'
import { createRoot } from 'react-dom/client'
import PromptEditor from '../../src/workbench/assets/PromptEditor'
import { useNodeMentionSource } from '../../src/workbench/generationCanvas/nodes/useNodeMentionSource'
import { useGenerationCanvasStore as graph } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore as project } from '../../src/workbench/project/projectCanvasStore'
import { MagicReferenceButton } from '../../src/workbench/generationCanvas/nodes/MagicReferenceButton'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import '../../src/i18n'

const video:GenerationCanvasNode = {id:'v',kind:'video',title:'N08',position:{x:0,y:0},prompt:'[素材引用]\n站位：\n[正文]\n走廊：',
  meta:{archetype:{id:'sixhome-video',modeId:'reference'},referenceImageUrls:[location.origin+'/actor.png']}}
const drawing:GenerationCanvasNode = {id:'diagram',kind:'image',title:'走廊站位',position:{x:0,y:0},
  meta:{blockingForVideoNodeId:'v',sceneDraftKey:'shot-blocking:v'},result:{type:'image',id:'done-1',url:location.origin+'/start-diagram.png'}}
graph.setState({nodes:[video,drawing],edges:[]})
project.setState({projectId:'fixture',activeCanvasId:'scene',canvases:[]})
Object.assign(window,{cutReference:()=>{const store=graph.getState(); store.disconnectEdge(store.edges[0].id)}})
function Fixture() {
  const node=graph(state=>state.nodes[0])
  const edges=graph(state=>state.edges)
  const source=useNodeMentionSource(node,[])
  return <main style={{padding:35}}>
    <PromptEditor value={node.prompt || ''} onChange={prompt=>graph.getState().updateNode(node.id,{prompt})}
      mentionCandidates={source.orderedMentionReferences} mentionSearch={source.mentionSearch} onMentionSelect={source.onMentionSelect} />
    <MagicReferenceButton node={node} assets={[]} compact />
    <output data-edges={edges.length} data-mode={edges[0]?.mode}>{node.prompt}</output>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
