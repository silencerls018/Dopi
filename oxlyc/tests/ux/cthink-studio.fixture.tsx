import React from 'react'
import { createRoot } from 'react-dom/client'
import CThinkNodeBody from '../../src/workbench/generationCanvas/nodes/cthink/CThinkNodeBody'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { WorkbenchNavigationRail } from '../../src/ui/app-shell/WorkbenchNavigationRail'
import '../../src/i18n'

const preset = { name: 'Ink', display_name: '水墨图像模型', engine_type: 'image', backend_engine: 'Comfy', scene: true, schema: { themes: ['subject', 'reference'], theme_title: '任务模式', theme_labels: { subject: '保持输入素材中的主体细节、服装、姿态与画面构图一致', reference: '参考图' }, default_theme: 'subject', per_theme: { subject: {}, reference: {} }, params: [{ key: 'subject_source', type: 'choice', label: '输入素材的主体', choices: ['保持输入素材中的主体细节、服装、姿态与画面构图一致'], default: '保持输入素材中的主体细节、服装、姿态与画面构图一致' }] }, media_capability: { max_images: 1, supported_tasks: ['image_edit'] }, models_config: { loras: [{ model: 'ink.safetensors', weight: 0.75, enabled: true }] }, resolution_config: { aspect_ratios: ['720*1280', '1280*720', '1024*1024'], default_aspect_ratio: '1280*720' } }
const missing = { ...preset, name: 'Missing', display_name: '待下载模型', missing: true, models_config: {} }
let downloaded = false
let started = 0
let calls = 0
let online = true
const metadata = new Map()
const preview = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="160"><rect width="120" height="160" fill="#819d82"/><circle cx="60" cy="52" r="28" fill="#d9e6c7"/><path d="M20 160L55 82L104 160" fill="#244333"/></svg>')}`
window.oxlycDesktop = { simpai: {
  discover: async () => ({ ok: online, baseUrl: 'http://127.0.0.1:8191' }),
  presence: async () => ({ ok: online }),
  presets: async () => ({ ok: true, presets: [preset, { ...missing, missing: !downloaded }] }),
  modelCatalog: async () => ({ catalog: { lora_filenames: ['ink.safetensors', ...Array.from({ length: 88 }, (_, i) => 'plain-' + i + '.safetensors'), 'portrait.safetensors'], model_filenames: ['base.safetensors'] } }),
  loraDetails: async ({ names, includePreview }) => names.map((name) => { const hasPreview = name === 'ink.safetensors' || name === 'portrait.safetensors' || Boolean(metadata.get(name)?.preview); return { name, available: true, hasPreview, ...(includePreview === false ? {} : { preview: hasPreview ? preview : undefined }), ...(metadata.get(name) || {}) } }),
  saveLora: async ({ name, displayName, chooseImage }) => {
    const next = { ...(metadata.get(name) || {}), ...(displayName !== undefined ? { displayName } : {}), ...(chooseImage ? { preview } : {}) }
    metadata.set(name, next)
    return { item: { name, available: true, preview, ...next } }
  },
  modelStatus: async ({ preset_node }) => {
    const requested = (preset_node.preset as { name: string }).name
    if (requested !== 'Missing' || downloaded) return { ok: true, ready: true, missing_models: [] }
    if (started && Date.now() - started > 6000) { downloaded = true; return { ok: true, ready: true, missing_models: [] } }
    const failed = calls === 1 && Date.now() - started > 1500
    return { ok: true, ready: false, can_download: true, missing_models: [{ cata: 'checkpoints', path_file: 'missing.safetensors', size: 104857600, status_key: 'checkpoints/missing.safetensors', download_status: started ? failed ? { error: '测试连接中断', percent: 35 } : { percent: 35, current: 36700160, total: 104857600 } : {} }] }
  },
  modelDownloads: async () => { started = Date.now(); calls++; return { ok: true, queued_count: 1 } },
  dryRun: async () => ({ ok: true }),
  run: async (payload) => { window.fixtureLastRun = payload; return { ok: true } },
  poll: async () => ({ state: 'finished', percent: 100, assets: [{ output_path: 'fixture.png' }] }),
  control: async () => ({ ok: true }),
  importOutput: async () => ({ id: 'fixture-output', data: { url: preview } }),
} } as typeof window.oxlycDesktop
useProjectCanvasStore.setState({ projectId: 'cthink-window-test' })
const node = useGenerationCanvasStore.getState().addNode({ kind: 'cthink', title: 'C-Think AI', position: { x: 0, y: 0 } })
Object.defineProperty(window, 'fixtureDebug', { get: () => useGenerationCanvasStore.getState().nodes.map(({ id, status, error, progress }) => ({ id, status, error, progress })) })
function Fixture() {
  const [count, setCount] = React.useState(0)
  const [visible, setVisible] = React.useState(true)
  const resultCount = useGenerationCanvasStore((state) => state.nodes.filter((item) => item.meta?.cthinkParentId === node.id).length)
  return <div className="flex h-screen bg-white text-black"><WorkbenchNavigationRail workspaceMode="generation" onWorkspaceModeChange={() => {}} botMode={false} onBotModeChange={() => {}} /><div><button onClick={() => setCount((n) => n + 1)}>画布操作 {count}</button><button onClick={() => setVisible((value) => !value)}>模拟节点移出视野</button><button onClick={() => { online = false }}>停止测试服务</button><button onClick={() => { online = true }}>启动测试服务</button><span>画布结果 {resultCount}</span>{visible ? <div style={{ position: 'relative', width: 360, height: 260 }}><CThinkNodeBody node={node} /></div> : null}</div></div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
