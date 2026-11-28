import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/i18n'
import { MagicReferenceButton } from '../../src/workbench/generationCanvas/nodes/MagicReferenceButton'
import { CanvasProjectAssetsSession } from '../../src/workbench/assets/CanvasProjectAssetsSession'
import '../../src/workbench/generationCanvas/nodes/nodeInlineComposer.css'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { projectPromptForDisplay } from '../../src/workbench/assets/promptMentions'
import { resolveGenerationReferences } from '../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

const original = '- @城头帅帐 城头帅帐：帐内宽大的帅案。\n- @青龙 青龙：深色衣袍。\n- @青龙偃月刀 青龙偃月刀：长柄月牙刀刃。'
const nodes: GenerationCanvasNode[] = [
  { id: 'video', kind: 'video', title: '对话', position: { x: 600, y: 0 }, categoryId: 'shots', prompt: original,
    meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } },
  ...['青龙', '青龙偃月刀'].map((title, index) => ({
    id: `image-${index}`, kind: 'image' as const, title, position: { x: 0, y: index * 300 }, categoryId: 'cast',
    result: { id: `result-${index}`, type: 'image' as const, url: `${location.origin}/image/${index}.png`, createdAt: 1 },
  })),
]
const first = { nodes, edges: [], groups: [] }
const second = { nodes: [
  { ...nodes[0], prompt: '@青龙。' },
  { ...nodes[1], id: 'other-image', result: { id: 'other-image', type: 'image' as const, url: location.origin + '/image/other.png', createdAt: 1 } },
], edges: [], groups: [] }
useProjectCanvasStore.setState({ projectId: new URLSearchParams(location.search).get('project') || 'reference-fixture', activeCanvasId: 'one', canvases: [
  { id: 'one', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: first },
  { id: 'two', name: '1-2', createdAt: 2, updatedAt: 2, snapshot: second },
] })
useGenerationCanvasStore.getState().restoreSnapshot(first)
Object.assign(window, { referenceAudit: {
  original,
  switchScene: switchProjectCanvas,
  addVideo: () => useGenerationCanvasStore.getState().addNode({ kind: 'video', prompt: '@青龙。', meta: nodes[0].meta, select: false }).id,
  read: () => {
    const state = useGenerationCanvasStore.getState()
    const target = state.nodes.find(node => node.id === 'video')!
    const refs = resolveGenerationReferences(target, state)
    return { prompt: target.prompt, edges: state.edges, referenceImages: refs.referenceImages,
      display: projectPromptForDisplay(target.prompt!, refs.referenceImages, true) }
  },
} })
function Fixture() {
  const state = useGenerationCanvasStore()
  const target = state.nodes.find(node => node.id === 'video')!
  const refs = resolveGenerationReferences(target, state)
  return <main style={{ padding: 40, fontSize: 22, lineHeight: 1.8, minHeight: '100vh', color: '#eee', background: '#20201e' }}>
    <h1>场景与角色设定</h1>
    <CanvasProjectAssetsSession />
    {state.nodes.filter(node => node.kind === 'video').map(node => (
      <span key={node.id} data-video={node.id}><MagicReferenceButton node={node} assets={[]} compact={node.id !== target.id} /></span>
    ))}
    <pre data-testid="prompt" style={{ whiteSpace: 'pre-wrap' }}>{projectPromptForDisplay(target.prompt!, refs.referenceImages, true)}</pre>
    <div data-testid="edges">参考连接：{state.edges.length}</div>
  </main>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
