import React from 'react'
import { createRoot } from 'react-dom/client'
import { DepthVideoParameterPanel } from '../../src/workbench/generationCanvas/nodes/DepthVideoParameterPanel'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import '../../src/i18n'
const added = useGenerationCanvasStore.getState().addNode({ kind: 'video', title: '深度图', position: { x: 0, y: 0 }, meta: { localProcessor: 'video-depth' } })
function Fixture() {
 const node = useGenerationCanvasStore(s => s.nodes.find(n => n.id === added.id))!
 return <div style={{ position: 'relative', width: 0, margin: '24px 0 0 6px' }}><DepthVideoParameterPanel node={node} /></div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
