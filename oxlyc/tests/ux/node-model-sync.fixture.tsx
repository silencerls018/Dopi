import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import type { DesktopBridge } from '../../src/desktop/bridge'
import BaseGenerationNode from '../../src/workbench/generationCanvas/nodes/BaseGenerationNode'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { preloadModelOptions, getCatalogHealth, notifyModelOptionsRefresh } from '../../src/config/modelCatalogCache'

const modelKey = 'lib-image-2.5-s'
const schema = {
  modelKey, modality: 'image',
  properties: {
    modeType: { items: { image2image: [1, 8] } },
    ratio: { enum: ['1:1', '16:9', '9:16'], default: '1:1' },
    resolution: { enum: ['1K', '2K', '4K'], default: '1K' },
    seed: { min: 0, max: 99999, default: 0 },
  },
  config: { generateTypes: { text: true }, settings: ['ratio', 'resolution'], advancedSettings: ['seed'] },
}
const models = [
  { modelKey, vendorKey: 'libtv-live', kind: 'image', enabled: true, labelZh: 'Synced LibTV Image', meta: { libtvSchema: schema } },
  { modelKey: 'fixture-other', vendorKey: 'fixture', kind: 'image', enabled: true, labelZh: 'Other Image', meta: { archetypeId: 'libtv-general-image-pro' } },
]
window.oxlycDesktop = {
  modelCatalog: {
    listVendors: async () => ['libtv-live', 'fixture'].map(key => ({ key, name: key, enabled: true, authType: 'none' })),
    listModels: async () => models,
    health: async () => ({ ok: true, issues: [], byKind: [], counts: {} }),
  },
  projects: { list: async () => [] }, assets: { list: async () => ({ items: [] }) },
  previewCache: { lookup: async (jobs: unknown[]) => jobs.map(() => ({ url: '/thumbnail/result.png' })) },
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
await Promise.all([preloadModelOptions('image'), getCatalogHealth()])

let writes = 0
canvas.subscribe((state, previous) => {
  if (state.nodes.find(node => node.id === 'target')?.meta !== previous.nodes.find(node => node.id === 'target')?.meta) writes++
})
function load({ reference = 'edge', synced = false, vendorMissing = false, empty = false, omitSeed = false } = {}) {
  const source = { ...createGenerationNode({ id: 'source', kind: 'image', x: 900, y: 120 }),
    result: { type: 'image' as const, url: '/image/reference.png', createdAt: 1 }, status: 'success' as const,
    meta: { modelKey: 'fixture-other', modelVendor: 'fixture', vendor: 'fixture' },
  }
  const target = { ...createGenerationNode({ id: 'target', kind: 'image', x: 100, y: 120 }),
    title: 'Model sync regression', prompt: '保留这段提示词：窗前的女人，雨夜，16:9。', size: { width: 600, height: 280 },
    meta: {
      ...(empty ? {} : { modelKey, modelAlias: modelKey, imageModel: modelKey }),
      ...(vendorMissing || empty ? {} : { modelVendor: 'libtv-live', vendor: 'libtv-live', imageModelVendor: 'libtv-live' }),
      ...(synced ? { libtvSchema: structuredClone(schema) } : {}),
      archetype: { id: synced ? `libtv-schema:${modelKey}` : 'libtv-lib-image-25-pro', modeId: reference === 'none' ? 't2i' : 'i2i' },
      ratio: '16:9', resolution: '2K', ...(!omitSeed && { seed: 1234 }), userCustomField: 'keep-me',
      ...(reference === 'local' ? { referenceImageUrls: ['/image/local-reference.png'] } : {}),
    },
  }
  canvas.getState().restoreSnapshot({ nodes: [source, target], edges: reference === 'edge' ? [{ id: 'reference', source: 'source', target: 'target', mode: 'reference' }] : [], groups: [], selectedNodeIds: ['target'] })
  writes = 0
}
load()
Object.assign(window, { modelSyncTest: {
  canvas, load, schema,
  refreshSchema: (changed: boolean) => {
    const nextSchema = structuredClone(schema)
    if (changed) nextSchema.properties.modeType.items.image2image = [1, 10]
    models[0].meta.libtvSchema = nextSchema
    notifyModelOptionsRefresh('all')
  },
  snapshot: () => ({ node: canvas.getState().nodes.find(node => node.id === 'target'), edges: canvas.getState().edges, writes }),
} })
function App() {
  const nodes = canvas(state => state.nodes)
  const selected = canvas(state => state.selectedNodeIds)
  return <MantineProvider><div className="generation-canvas-v2__stage" style={{ position: 'fixed', inset: 0 }}>
    {nodes.map(node => <BaseGenerationNode key={node.id} node={node} selected={selected.includes(node.id)} />)}
  </div></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
