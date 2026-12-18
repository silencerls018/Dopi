import React from 'react'
import { createRoot } from 'react-dom/client'
import { audioSample } from './fixtures/audioSample'
import AssetTile from '../../src/workbench/assets/AssetTile'
import { AssetBrowserThumb } from '../../src/workbench/assets/AssetBrowserThumb'
import { AssetMentionDisplay } from '../../src/workbench/assets/AssetMentionChip'
import type { AssetRef } from '../../src/workbench/assets/assetTypes'
import { MagicReferenceButton } from '../../src/workbench/generationCanvas/nodes/MagicReferenceButton'
import { currentMentionReferences } from '../../src/workbench/generationCanvas/nodes/mentionCandidates'
import { magicBindings } from '../../src/workbench/generationCanvas/model/magicReferenceBindings'
import { resolveGenerationReferences } from '../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { buildVideoGenerationRequest } from '../../src/workbench/generationCanvas/runner/videoActions'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore as graph } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { reconcileCanvasMagicReferences } from '../../src/workbench/generationCanvas/nodes/automaticMagicReferences'
import { useCanvasComposerPreference } from '../../src/workbench/generationCanvas/store/canvasComposerPreference'
import { useProjectCanvasStore as project } from '../../src/workbench/project/projectCanvasStore'
import { trackCanvasInteractions } from '../../src/workbench/generationCanvas/components/canvasInteractionQuiet'
import type { DesktopBridge } from '../../src/desktop/bridge'
import '../../src/i18n'

const calls: unknown[] = []
Object.assign(window, { previewCalls: calls })
window.oxlycDesktop = { previewCache: {
  lookup: async (requests: unknown[]) => { calls.push({ lookup: requests }); return requests.map(() => null) },
  generate: async (request: { kind: string; profile: string; url: string }) => {
    calls.push({ generate: request })
    const name = request.url.endsWith('/alternate.png') ? 'alternate' : request.kind
    return { url: `/preview-${name}-${request.profile}.svg` }
  },
} } as unknown as DesktopBridge
trackCanvasInteractions()
const style = document.createElement('style')
style.textContent = '.tile { width:56px;height:56px;position:relative;overflow:hidden } .tile img {width:56px;height:56px} .generation-canvas-v2__stage {padding:40px;display:flex;gap:40px;width:600px;height:200px}'
document.head.append(style)
const params = new URLSearchParams(location.search)
const root = createRoot(document.getElementById('root')!)
const choice = params.get('choice')
function ChoiceFixture({ source, assets }: { source: AssetRef; assets: AssetRef[] }) {
  const nodes = graph(state => state.nodes)
  const edges = graph(state => state.edges)
  const refs = currentMentionReferences(nodes[0], nodes, edges)
  const [binding] = magicBindings(nodes[0])
  const linked = nodes.find(node => node.id === edges.find(edge => edge.target === nodes[0].id)?.source)
  return <div style={{ padding: 60 }}>
    <MagicReferenceButton node={nodes[0]} assets={assets} compact />
    <div style={{ position: 'absolute', right: 30, bottom: 40 }}>
      <AssetMentionDisplay url={source.renderUrl} kind={source.kind} index={1} />
    </div>
    <output data-node-count={nodes.length} data-edges={edges.length} data-source={linked?.id}
      data-binding-node={binding?.nodeId} data-binding-canvas={binding?.canvasId} data-original={source.renderUrl}
      data-reference={refs[0]?.url || ''} data-ref-kind={refs[0]?.kind}>{nodes[0].prompt}</output>
  </div>
}
if (choice) {
  const projectFile = choice === 'poster' || choice === 'sound' || choice === 'file'
  const kind = choice === 'poster' || choice === 'video' ? 'video' : choice === 'sound' || choice === 'audio' ? 'audio' : 'image'
  const source: AssetRef = { id: 'source', kind, name: 'Hero', renderUrl: kind === 'video' ? '/original.webm' : kind === 'audio' ? audioSample(0) : 'oxlyc-local://asset/p/assets/image.png',
    thumbUrl: kind === 'video' ? '/thumbnail/poster.png' : undefined, source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'assets/Hero' } }
  const other: GenerationCanvasNode = { id: 'external', kind: 'asset', title: source.name, position: { x: 0, y: 0 },
    result: { id: 'result', type: kind, url: source.renderUrl, createdAt: 1 } }
  const canvases = [{ id: '1-2', name: '1-2', createdAt: 1, updatedAt: 1,
    snapshot: { nodes: projectFile ? [] : [other], groups: [], edges: [] } }]
  if (choice === 'duplicates' || choice === 'late-local') {
    const alternate = { ...other, id: 'alternate', categoryId: 'cast', result: { ...other.result!, url: 'oxlyc-local://asset/p/assets/alternate.png' } }
    canvases.push({ id: '1-3', name: '1-3', createdAt: 2, updatedAt: 2, snapshot: { nodes: [alternate], groups: [], edges: [] } })
  }
  project.setState({ projectId: 'p', activeCanvasId: '1-1', canvases })
  const target: GenerationCanvasNode = { id: 'target', title: 'Target', kind: 'video', prompt: '@Hero', position: { x: 0, y: 0 },
    meta: { modelKey: 'fixture-seedance', modelVendor: 'fixture', vendor: 'fixture', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } }
  Object.assign(window, { previewVideoRequest() {
    const state = graph.getState()
    const shot = state.nodes.find(node => node.id === target.id)!
    return buildVideoGenerationRequest(shot, { references: resolveGenerationReferences(shot, state) }).request
  } })
  const local: GenerationCanvasNode = { ...other, id: 'local', categoryId: 'scene', result: { ...other.result!, url: '/original-local.png' } }
  const handlinked = choice === 'handlinked'
  if (handlinked) target.prompt = '镜头转向窗边。'
  const alternateLocal = { ...other, id: 'local-alternate', categoryId: 'shots' }
  graph.getState().restoreSnapshot({ nodes: handlinked ? [target, local, alternateLocal] : [target], groups: [], edges: [] })
  if (handlinked) graph.getState().connectNodes(local.id, target.id, 'character_ref')
  if (choice === 'late-local') {
    useCanvasComposerPreference.getState().setAutomaticReferences(true)
    Object.assign(window, { addLocalAlternative: () => graph.getState().restoreGraph([alternateLocal], []), finishLocalAsset: () => {
      graph.getState().restoreGraph([local], [])
      reconcileCanvasMagicReferences([], false)
    } })
  }
  const foreign: AssetRef = { ...source, id: 'foreign', renderUrl: '/another-project.png',
    origin: { source: 'project', projectId: 'another-project', relativePath: 'assets/Hero.png' } }
  root.render(<ChoiceFixture source={source} assets={projectFile ? [source, foreign] : [foreign]} />)
} else root.render(params.has('browser') ? <div data-asset-browser-scroll style={{ width: 800, height: 240, overflow: 'auto', display: 'flex' }}>
  {[
    { id: 'small', kind: 'image' as const, size: 72 },
    { id: 'large', kind: 'image' as const, size: 160 },
    { id: 'duplicate', kind: 'image' as const, size: 160 },
    { id: 'video', kind: 'video' as const, size: 160 },
    { id: 'inactive', kind: 'image' as const, size: 160 },
    { id: 'offscreen', kind: 'image' as const, size: 160 },
  ].map(({ id, kind, size }) => <div key={id} data-testid={id} style={{ width: size, height: 100, flexShrink: 0, ...(id === 'offscreen' ? { marginLeft: 5000 } : {}) }}>
    <AssetBrowserThumb tileSize={size} playSize={22} active={id !== 'inactive'} asset={{ id, kind, name: id,
      renderUrl: `oxlyc-local://asset/p/assets/${id === 'inactive' || id === 'offscreen' ? id : kind}.png`,
      source: 'project', origin: { source: 'project', projectId: 'p', relativePath: 'assets/test' },
    }} />
  </div>)}
</div> : <div className="generation-canvas-v2__stage">
  {(['image', 'video'] as const).map(kind => <div key={kind} data-testid={kind}><AssetTile className="tile" asset={{
    id: kind, kind, name: kind, renderUrl: `oxlyc-local://asset/p/assets/${kind}.${kind === 'image' ? 'png' : 'mp4'}`,
    source: 'project', origin: { source: 'project', projectId: 'p', relativePath: `assets/${kind}` },
  }} /></div>)}
</div>)
