import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import TextDocumentNode from '../../src/workbench/generationCanvas/nodes/render/TextDocumentNode'
import { useGenerationCanvasStore as useCanvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { defaultVideoPromptSectionRules } from '../../src/workbench/common/videoPromptSectionPreference'

const paragraph = (text: string, bold = false) => ({
  type: 'paragraph', content: [{ type: 'text', text, ...(bold && { marks: [{ type: 'bold' }] }) }],
})
const note = (id: string, ...content: unknown[]) => ({
  ...createGenerationNode({ id, kind: 'text' }),
  contentJson: { type: 'doc' as const, content },
})
const nodes = [
  note('plain', paragraph('  <b>literal</b>  '), { type: 'paragraph' }, paragraph('last')),
  note('rich', paragraph('Formatted', true)),
  note('section', paragraph(defaultVideoPromptSectionRules()[0].title), paragraph('Body')),
  ...Array.from({ length: 119 }, (_, index) => note('item' + index, paragraph('Note ' + index))),
]
useCanvas.setState({ nodes, edges: [] })
Object.assign(window, {
  readDocument() {
    const { nodes, persistRevision } = useCanvas.getState()
    return { ...nodes[0], persistRevision }
  },
  updateContent() {
    useCanvas.getState().updateNode('item0', { contentJson: note('item0', paragraph('Updated')).contentJson })
    const long = Array.from({ length: 40 }, (_, index) => paragraph('Line ' + index))
    useCanvas.getState().updateNode('item1', { contentJson: note('item1', ...long).contentJson })
  },
  rewriteSelection() {
    const state = useCanvas.getState()
    state.updateNode('plain', {
      result: { id: 'rewrite', type: 'text', text: 'Rewritten', createdAt: Date.now() },
      meta: { ...state.nodes[0].meta, textPendingSelectionApply: 'rewrite' },
    })
  },
})
function App() {
  const nodes = useCanvas(state => state.nodes)
  return <div className="generation-canvas-v2__stage" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, padding: 16 }}>
    {nodes.map(node => <div className="generation-canvas-v2-node" key={node.id} id={node.id} style={{ height: 255 }}>
      <TextDocumentNode node={node} />
    </div>)}
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
