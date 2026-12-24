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

const params = new URLSearchParams(location.search)
const size = { width: Number(params.get('w')) || 410, height: Number(params.get('h')) || 231 }
const kind = params.has('video') ? 'video' : 'image'
const vendorKey = 'doubao-native-' + kind
const model = kind === 'image'
  ? { id: 'seedream-5.5', name: 'Seedream 5.5', modes: ['text_to_image'] }
  : { id: 'seedance-2.0-fast', name: 'Seedance 2.0 Fast', modes: ['text_to_video'] }
const modelKey = vendorKey + '/' + model.id
const calls: unknown[] = []
const legacyRuntime = '豆包兼容检测失败（运行参数）：Error: Doubao runtime parameters are not ready; open a chat and retry at <anonymous>:13:23 at <anonymous>:47:5'
let chatPending = params.has('waitForChat')
let warmingUp = params.has('warmup')
let releaseMenu: () => void
const menuReady = new Promise<void>(resolve => { releaseMenu = resolve })
const forbidden = () => { calls.push('unexpected generation'); throw new Error('No generation during reconnect') }
window.oxlycDesktop = {
  nativeCanvas: {
    login: async (agent: string) => {
      calls.push(['login', agent])
      if (params.has('failOnce') && calls.length === 1) return { ok: false, error: '测试连接失败' }
      return { ok: true }
    },
    connectionStatus: async () => ({ installed: true, authState: 'verified' }),
  },
  nativeMedia: {
    status: async (provider: string, force: boolean) => {
      calls.push(['status', provider, force])
      if (params.has('warmup') && !warmingUp) await menuReady
      const reason = chatPending ? '豆包聊天页尚未就绪。请在豆包打开聊天页后再验证，无需发送消息。' : warmingUp ? legacyRuntime : ''
      warmingUp = false
      return { provider, version: '2.39.20', capabilities: [
        { vendorKey, kind, supported: true, enabled: true, available: !reason, models: reason ? [] : [model], reason },
      ] }
    },
  },
  tasks: { grantSpend: forbidden, run: forbidden },
  modelCatalog: {
    listVendorsAsync: async () => [{ key: vendorKey, name: '豆包', enabled: true }],
    listModelsAsync: async () => [{ vendorKey, modelKey, labelZh: model.name, enabled: true, kind }],
    healthAsync: async () => ({ ok: true, issues: [], byKind: [], counts: {} }),
  },
  projects: { list: async () => [] },
  assets: { list: async () => ({ items: [] }) },
  previewCache: { lookup: async (jobs: unknown[]) => jobs.map(() => ({ url: '/thumbnail/result.png' })) },
} as unknown as DesktopBridge

await i18n.changeLanguage('zh-CN')
// Existing results normally activate the history count and split actions in the same node.
const history = (kind === 'video' ? [] : [1, 2, 3]).map(n => ({
  id: 'prior-' + n, type: 'image' as const, url: location.origin + '/image/' + n + '.png', createdAt: 10 - n,
}))
const offline = '豆包本机连接不可用。请从豆包菜单或托盘完整退出，再点“启动豆包连接”；只关闭窗口可能仍在后台运行。'
const error = params.has('menu') ? '暂时无法读取豆包生成选项，请稍后刷新。'
  : params.has('switched') ? '豆包账号已切换，任务未提交。请确认账号后再生成。'
  : params.has('other') ? '网络请求超时' : params.has('savedRuntime') ? legacyRuntime
  : offline + (params.has('long') ? '\n' + 'fixture-details-'.repeat(100) : '')
const target = createGenerationNode({ id: 'target', kind, x: 260, y: 155 })
canvas.getState().restoreSnapshot({
  nodes: [{ ...target, prompt: '测试提示词', size, result: history[0], history, status: 'error', error,
    meta: { modelKey, modelVendor: vendorKey, userResized: true, previewHeight: size.height } }],
  edges: [], groups: [], selectedNodeIds: [target.id],
})
Object.assign(window, { reconnectFixture: {
  calls, read: () => canvas.getState().nodes[0], openChat: () => { chatPending = false; releaseMenu() },
} })
export function App() {
  const node = canvas(state => state.nodes[0])
  return <MantineProvider forceColorScheme={params.has('dark') ? 'dark' : 'light'}>
    <div className="generation-canvas-v2__stage" style={{ position: 'fixed', inset: 0 }}>
      <BaseGenerationNode node={node} selected />
    </div>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
