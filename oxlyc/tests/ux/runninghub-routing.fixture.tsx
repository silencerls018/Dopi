import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import NodeParameterControls from '../../src/workbench/generationCanvas/nodes/NodeParameterControls'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { preloadModelOptions, getCatalogHealth } from '../../src/config/modelCatalogCache'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveExecutableNodeFromCatalog } from '../../src/workbench/generationCanvas/runner/catalogTaskResolve'
import { runWorkbenchTaskByVendor } from '../../src/workbench/api/taskApi'
import { VendorOnboardCard } from '../../src/ui/onboarding/VendorOnboardCard'
import { ModelCardPresentation } from '../../src/ui/onboarding/modelCardPresentation'
import { KNOWN_VENDORS } from '../../src/config/knownVendors'
import { getDesktopBridge } from '../../src/desktop/bridge'

await i18n.changeLanguage('zh-CN')
await Promise.all([preloadModelOptions('image'), getCatalogHealth()])
const modelKey = 'youchuan/text-to-image-v82'
function load(empty = false) {
  const node = { ...createGenerationNode({ id: 'target', kind: 'image' }), prompt: '保留提示词：窗前的树', meta: empty ? {} : {
    modelKey, modelVendor: 'runninghub', imageModel: modelKey, imageModelVendor: 'runninghub',
    archetype: { id: `runninghub-schema:${modelKey}`, modeId: 'edit' },
    aspectRatio: '16:9', quality: '', chaos: 42, hd: false, userCustomField: 'keep-me',
  } }
  canvas.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [], selectedNodeIds: [node.id] })
}
load()
Object.assign(window, { routingFixture: {
  load,
  snapshot: () => canvas.getState().nodes[0],
  taskKind: () => buildCatalogTaskRequest(canvas.getState().nodes[0]).request.kind,
  options: () => preloadModelOptions('image'),
  run: async () => {
    const node = await resolveExecutableNodeFromCatalog(canvas.getState().nodes[0], {})
    const { vendor, request } = buildCatalogTaskRequest(node)
    return runWorkbenchTaskByVendor(vendor, request)
  },
} })
function App() {
  const node = canvas(state => state.nodes[0])
  const [catalog, setCatalog] = React.useState<any>(null)
  const refresh = React.useCallback(() => { void getDesktopBridge()!.modelCatalog.settingsSnapshot!().then(setCatalog) }, [])
  React.useEffect(() => {
    refresh()
    window.addEventListener('oxlyc-model-catalog-changed', refresh)
    return () => window.removeEventListener('oxlyc-model-catalog-changed', refresh)
  }, [refresh])
  const vendor = catalog?.vendors.find((v: any) => v.key === 'runninghub')
  return <MantineProvider><main style={{ padding: 32, maxWidth: 900 }}>
    <h1>RunningHub 画布参数回归</h1><p>{node.prompt}</p>
    <NodeParameterControls node={node} section="parameters" inline />
    <button onClick={() => void (window as any).routingFixture.run()}>模拟生成</button>
    {vendor && <ModelCardPresentation.Provider value="detail"><VendorOnboardCard
      directory={KNOWN_VENDORS.find(v => v.vendorKey === 'runninghub')!} vendorName="RunningHub"
      baseUrl={vendor.baseUrlHint} hasApiKey={vendor.hasApiKey} models={catalog.models} onChanged={refresh}
    /></ModelCardPresentation.Provider>}
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
