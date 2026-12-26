import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import '../../src/workbench/generationCanvas/nodes/nodeInlineComposer.css'
import i18n from '../../src/i18n'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { getCatalogHealth, preloadModelOptions } from '../../src/config/modelCatalogCache'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import NodeParameterControls from '../../src/workbench/generationCanvas/nodes/NodeParameterControls'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'

// Two baseline choices per kind. Defaults are deliberately different from the user's choices.
const models = ['A', 'B'].flatMap(suffix => [
  { kind: 'video', vendorKey: 'fixture', modelKey: 'video-' + suffix, labelZh: 'Video ' + suffix, enabled: true,
    meta: { archetypeId: 'runninghub-seedance' } },
  { kind: 'image', vendorKey: 'libtv-live', modelKey: 'image-' + suffix, labelZh: 'Image ' + suffix, enabled: true,
    meta: { libtvSchema: {
      modelKey: 'image-' + suffix, modality: 'image',
      properties: {
        modeType: { items: { image2image: [1, 8] } },
        ratio: { enum: ['1:1', '16:9', '9:16'], default: '1:1' },
        resolution: { enum: ['1K', '2K', '4K'], default: '1K' },
      },
      config: { generateTypes: { text: true }, settings: ['ratio', 'resolution'] },
    } } },
])
// The provider only advertises native ratios. The approximate choice belongs to the canvas.
const libImage26 = {
  kind: 'image', vendorKey: 'libtv-live', modelKey: 'lib-image-2.6-a', labelZh: 'Lib Image 2.6 Fast', enabled: true,
  meta: { libtvSchema: {
    modelKey: 'lib-image-2.6-a', modelName: 'Lib Image 2.6 Fast', modality: 'image',
    properties: {
      modeType: { items: { image2image: [0, 14] } },
      ratio: { displayName: '比例', enum: [{ value: 'auto', displayName: 'Auto' }, '1:1', '16:9', '9:16', '1:2', '9:21'], default: '16:9' },
      resolution: { displayName: '清晰度', enum: ['1K', '2K', '4K'], default: '2K', lockedWhen: { ratio: 'auto' } },
    },
    config: { generateTypes: { text: true }, settings: ['ratio', 'resolution'] },
  } },
}
window.oxlycDesktop = {
  modelCatalog: {
    listVendors: async () => ['fixture', 'libtv-live'].map(key => ({ key, name: key, enabled: true, authType: 'none' })),
    listModels: async ({ kind }: { kind: string }) => [...models, libImage26].filter(model => model.kind === kind),
    health: async () => ({ ok: true, issues: [], byKind: [], counts: {} }),
  },
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
if (!location.search.includes('cold')) {
  await Promise.all([preloadModelOptions('image'), preloadModelOptions('video'), getCatalogHealth()])
}
Object.assign(window, {
  memoryNodes: () => canvas.getState().nodes.map(node => node.meta),
  previewRequest: () => {
    const { request } = buildCatalogTaskRequest({ ...canvas.getState().nodes.at(-1)!, prompt: '树上的小鸟' })
    return { ratio: request.extras?.ratio, prompt: request.prompt }
  },
})

function App() {
  const node = canvas(state => state.nodes.at(-1))
  const add = canvas(state => state.addNode)
  return <MantineProvider>
    <nav style={{ display: 'flex', gap: 24, margin: 36 }}>
      <button onClick={() => add({ kind: 'video' })}>新建视频</button>
      <button onClick={() => add({ kind: 'image' })}>新建图片</button>
    </nav>
    <main style={{ margin: '320px auto 0', width: 780 }}>
      {node && <NodeParameterControls key={node.id} node={node} section="parameters" inline />}
    </main>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
