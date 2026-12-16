import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import { narrateDoubaoProgress } from '../../src/workbench/observability/narrate'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { nativeMediaVendorKey, type NativeMediaKind } from '../../electron/ai/nativeMedia/contract'
import { doubaoMediaModels } from '../../electron/ai/nativeMedia/doubaoModels'
import { NativeMediaSettings } from '../../src/workbench/settings/NativeMediaSettings'
import BaseGenerationNode from '../../src/workbench/generationCanvas/nodes/BaseGenerationNode'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'

// As in the desktop catalog, disabling a capability leaves its model registered
// and only disables the corresponding vendor. The renderer must refresh both.
const enabled = { image: false, video: false }
const params = new URLSearchParams(location.search)
const menu = {
  image: ['5.5', '5.0 Pro', '5.0 Flash', '4.5', '4.0'].map(version => ({
    id: 'seedream-' + version.toLowerCase().replaceAll(' ', '-'), model: version, name: 'Seedream ' + version,
    locked: version === '5.0 Pro', ratios: ['auto', '1:1', '16:9'], backgrounds: version === '5.5' ? ['disable', 'enable'] : [],
  })),
  video: ['Fast', 'Mini'].map(version => ({
    id: 'seedance-2.0-' + version.toLowerCase(), name: 'Seedance 2.0 ' + version, model: version,
    ratios: ['auto', '3:4', '4:3', '9:16', '16:9', '1:1', '21:9'], durations: Array.from({ length: 12 }, (_, i) => i + 4),
    ...(version === 'Fast' ? { maxReferences: 10, maxVideoReferences: 1, maxVideoSeconds: 15 } : {}),
  })),
}
const capabilities = () => (['image', 'video'] as const).map(kind => ({
  kind, vendorKey: nativeMediaVendorKey('doubao', kind), supported: true, available: true,
  enabled: enabled[kind], models: doubaoMediaModels(kind, menu), reason: '',
}))
const originalVideos = menu.video
let pendingVideos: typeof menu.video | undefined
const status = async () => {
  const catalogChanged = !!pendingVideos
  if (pendingVideos) menu.video = pendingVideos
  pendingVideos = undefined
  return { provider: 'doubao', version: '2.39.20', capabilities: capabilities(), catalogChanged }
}
window.oxlycDesktop = {
  nativeMedia: {
    status,
    setEnabled: async (_provider: string, kind: NativeMediaKind, value: boolean) => {
      enabled[kind] = value
      return status()
    },
  },
  modelCatalog: {
    listVendorsAsync: async () => [
      { key: 'fixture', name: 'Fixture', enabled: !params.has('empty'), authType: 'none' },
      ...capabilities().map(({ vendorKey, kind, enabled }) => ({
        key: vendorKey, name: `豆包 ${kind === 'image' ? '图片' : '视频'}（账号）`, enabled, authType: 'none',
        baseUrlHint: `local://doubao/${kind}`, meta: { nativeMedia: { provider: 'doubao', kind, available: true } },
      })),
    ],
    listModelsAsync: async (filter?: { kind?: string }) => capabilities().flatMap(({ vendorKey, kind, models }) => [
      { vendorKey: 'fixture', modelKey: `fixture-${kind}`, labelZh: `Other ${kind}`, kind, enabled: true },
      ...models.map(model => ({
        vendorKey, modelKey: `${vendorKey}/${model.id}`, labelZh: `豆包 · ${model.name}`, kind, enabled: true,
        meta: { nativeMedia: { ...model, provider: 'doubao', kind, model: model.id, available: true } },
      })),
    ]).filter(row => !filter?.kind || row.kind === filter.kind),
    healthAsync: async () => ({ ok: true, issues: [], byKind: [], counts: {} }),
  },
  projects: { list: async () => [] },
  assets: { list: async () => ({ items: [] }) },
  previewCache: { lookup: async (jobs: unknown[]) => jobs.map(() => ({ url: '/thumbnail/result.png' })) },
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
const kind = params.get('kind') === 'video' ? 'video' : 'image'
const target = createGenerationNode({ id: 'target', kind, x: 190, y: 210 })
const portrait = {
  ...createGenerationNode({ id: 'valeria', kind: 'image' }),
  title: 'Valeria Vance',
  result: { id: 'portrait', type: 'image' as const, url: location.origin + '/image/valeria.png', createdAt: 1 },
}
canvas.getState().restoreSnapshot({
  nodes: [{ ...target, prompt: '保留这段提示词', size: { width: 600, height: 250 } }, ...(kind === 'video' ? [portrait] : [])],
  edges: [], groups: [], selectedNodeIds: [target.id],
})
Object.assign(window, { doubaoPicker: {
  snapshot: () => canvas.getState().nodes[0],
  observe: (stage: string) => {
    canvas.setState(state => ({ nodes: state.nodes.map(node => node.id !== target.id ? node : {
      ...node, status: stage === 'paused' ? 'recoverable' as const : 'running' as const,
      error: stage === 'paused' ? '豆包已受理，暂时无法确认进度。请检查豆包连接和登录账号，再重新拉取原任务。' : undefined,
      progress: { phase: 'generating', message: narrateDoubaoProgress(stage, 68000), updatedAt: Date.now() },
    }) }))
  },
  edges: () => canvas.getState().edges,
  // Only a fresh desktop probe applies these changes to the catalog.
  changeVideos: (restore: boolean) => {
    pendingVideos = restore ? originalVideos : [
      originalVideos[0], { ...originalVideos[0], id: 'seedance-2.7', name: 'Seedance 2.7', model: 'new-option' },
    ]
  },
} })
export function App() {
  const node = canvas(state => state.nodes[0])
  return <MantineProvider>
    <div className="generation-canvas-v2__stage" style={{ position: 'fixed', inset: 0 }}>
      <BaseGenerationNode node={node} selected />
    </div>
    <div style={{ position: 'fixed', top: 0, left: 20, width: 730 }}>
      <NativeMediaSettings provider="doubao" loggedIn />
    </div>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
