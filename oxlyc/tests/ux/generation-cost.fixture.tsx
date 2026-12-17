import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import '../../src/workbench/generationCanvas/nodes/nodeInlineComposer.css'
import i18n from '../../src/i18n'
import { parseTapnowDetail, tapnowModelKey } from '../../electron/catalog/tapnowSchema'
import { parseUpdreamModels, updreamModelKey } from '../../electron/catalog/updreamSchema'
import type { GenerationCost, GenerationCostRequest } from '../../electron/shared/generationCost'
import { preloadModelOptions } from '../../src/config/modelCatalogCache'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { buildNodeModelChangePatch } from '../../src/workbench/generationCanvas/nodes/buildNodeModelChangePatch'
import NodeGenerationComposer from '../../src/workbench/generationCanvas/nodes/NodeGenerationComposer'
import { useGenerationCanvasStore as graph } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore as project } from '../../src/workbench/project/projectCanvasStore'

const params = new URLSearchParams(location.search)
const vendor = params.get('vendor') || 'tapnow'
const tapnowModel = parseTapnowDetail({
  name: 'seedream-5.5', kind: 'image', tools: ['create_image'], reference_images_max: 10,
  parameters: { resolution: { type: 'string', values: ['2K', '4K'], default: '2K' } },
}, { prompt: { type: 'string' }, model: { type: 'string' }, image_ids: { maxItems: 10 }, resolution: { type: 'string' } }, true)!
const oiioiiModel = { id: 10, key: 'seedream45', name: 'Seedream', domain: 'image', sizes: ['2k'], aspect_ratios: ['1:1'],
  reference_image_count_max: 1, generation_input_contract: { media: { image: true }, prompt_only_supported: true } }
const [updreamModel] = parseUpdreamModels('image', { models: [{
  value: 'gpt-image-2', label: '画境 2', ratios: ['1:1'], resolutions: ['1k', '2k'], max_reference_images: 3,
}] })
const models = [
  { vendorKey: 'updream', kind: 'image', modelKey: updreamModelKey(updreamModel), labelZh: 'Updream · 画境 2', meta: { updreamModel } },
  { vendorKey: 'tapnow', kind: 'image', modelKey: tapnowModelKey(tapnowModel), labelZh: 'Seedream 5.5', meta: { tapnowModel } },
  { vendorKey: 'oiioii', kind: 'image', modelKey: 'oiioii-10', labelZh: 'Seedream', meta: { oiioiiModel } },
  { vendorKey: 'runninghub', kind: 'video', modelKey: 'bytedance/seedance-2.0-global', labelZh: 'Seedance 2.0', meta: { archetypeId: 'runninghub-seedance' } },
  { vendorKey: 'sixhome', kind: 'image', modelKey: 'seedream-5.0-lite', labelZh: 'Seedream 5 Lite', meta: { archetypeId: 'sixhome-image' } },
] as const
const model = models.find(m => m.vendorKey === vendor)!
const { kind, modelKey } = model
const listVendors = async () => [{ key: vendor, name: vendor, enabled: true, hasApiKey: true, authType: 'bearer' }]
const listModels = async () => [{ ...model, enabled: true }]
const audit = { previews: [] as GenerationCostRequest[], grants: [] as unknown[], runs: [] as unknown[] }
async function previewCost(input: GenerationCostRequest): Promise<GenerationCost> {
  audit.previews.push(input)
  const { vendor, variants, sendInputs } = input
  if (vendor === 'runninghub') return { state: 'price', amount: 2.5 * variants, variants, unit: 'CNY' }
  if (vendor === 'oiioii') return { state: 'price', amount: 30 * variants, variants, unit: 'points' }
  if (vendor === 'updream') return params.has('unavailable')
    ? { state: 'unavailable' }
    : { state: 'price', amount: 40 * variants, variants, unit: 'points', listPriceOnly: true }
  const { archetypeInput, resolution } = (input.request as { extras: { archetypeInput: Record<string, unknown>; resolution: string } }).extras
  const refs = archetypeInput.tapnow_images
  if (Array.isArray(refs) && refs.length && !sendInputs) return { state: 'inputs', images: refs.length }
  const each = resolution === '4K' ? 9 : 5
  return { state: 'price', amount: each * variants, variants, unit: 'Tapies',
    ticket: 'fixture-ticket-' + audit.previews.length, insufficient: params.has('insufficient') }
}
window.oxlycDesktop = {
  tasks: {
    previewCost,
    grantSpend: async (input: unknown) => { audit.grants.push(input); return { grantId: 'fixture-only' } },
    run: async (input: unknown) => {
      audit.runs.push(input)
      return { id: 'fixture-only', status: 'succeeded', assets: [{ type: kind, url: '/image/result.png' }] }
    },
  },
  modelCatalog: { listVendors, listModels, listVendorsAsync: listVendors, listModelsAsync: listModels,
    listMappingsAsync: async () => [], health: async () => ({ ok: true, issues: [], byKind: [], counts: {} }) },
  projects: { list: async () => [] }, assets: { list: async () => ({ items: [] }) },
  previewCache: { lookup: async (requests: unknown[]) => requests.map(() => ({ url: '/thumbnail/mock.png' })) },
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
await preloadModelOptions(kind)

const target: GenerationCanvasNode = { id: 'target', title: '生成', kind, status: 'idle', position: { x: 300, y: 0 },
  prompt: '远山浮在云海之上，晨光透过松林，薄雾缓缓散开。' }
const asset: GenerationCanvasNode = { id: 'ref', kind: 'asset', title: '参考图', position: { x: 0, y: 0 },
  result: { id: 'ref1', createdAt: 1, type: 'image', url: 'oxlyc-local://asset/fixture/ref1.png' } }
const nodes = [asset, target]
const edges: GenerationCanvasEdge[] = params.has('references')
  ? [{ id: 'edge', source: asset.id, target: target.id, mode: 'reference' }] : []
const option = { vendor, modelKey, value: modelKey, label: model.labelZh, meta: model.meta }
target.meta = buildNodeModelChangePatch({ node: target, nodes, edges, vendor, value: modelKey, modelOptions: [option] }).meta
const snapshot = { nodes, edges, groups: [] }
project.setState({ projectId: 'fixture', activeCanvasId: 'scene',
  canvases: [{ id: 'scene', name: '01', snapshot, createdAt: 1, updatedAt: 1 }] })
graph.getState().restoreSnapshot(snapshot)
const current = () => graph.getState().nodes.find(n => n.id === target.id)!
Object.assign(window, {
  audit,
  changeSettings: (patch: Record<string, unknown>) => graph.getState().updateNode(target.id, { meta: { ...current().meta, ...patch } }),
  replaceReference: () => graph.getState().updateNode(asset.id, {
    result: { ...asset.result!, id: 'ref2', url: 'oxlyc-local://asset/fixture/ref2.png' },
  }),
})

export function App() {
  const node = graph(s => s.nodes.find(n => n.id === target.id)!)
  return <MantineProvider forceColorScheme="dark">
    <main className="generation-canvas-v2__stage" style={{ position: 'absolute', inset: 0, background: '#111419' }}>
      <article className="node-inline-composer" style={{ position: 'relative', margin: '180px auto', width: 480 }}>
        <NodeGenerationComposer inline node={node} visualSize={{ width: 480, height: 180 }} />
      </article>
    </main>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
