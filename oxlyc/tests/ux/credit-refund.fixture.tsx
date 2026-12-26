import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import { ConfirmDialogHost } from '../../src/design/confirmDialog'
import type { DesktopBridge } from '../../src/desktop/bridge'
import BaseGenerationNode from '../../src/workbench/generationCanvas/nodes/BaseGenerationNode'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { captureGenerationOrigin } from '../../src/workbench/generationCanvas/runner/generationOwner'
import { useGenerationQueueStore } from '../../src/workbench/generationCanvas/runner/generationQueueStore'
import { TaskCenterPanel } from '../../src/workbench/taskCenter/TaskCenterPanel'

const params = new URLSearchParams(location.search)
const size = params.has('small') ? { width: 240, height: 120 } : { width: 410, height: 231 }
const modelKey = 'lib-image-2'
const vendorKey = 'libtv-live'
const calls: string[] = []
const forbidden = () => { calls.push('unexpected submission'); throw new Error('Unexpected submission') }
window.oxlycDesktop = {
  tasks: { grantSpend: forbidden, run: forbidden },
  modelCatalog: {
    listVendorsAsync: async () => [{ key: vendorKey, name: 'LibTV', enabled: true }],
    listModelsAsync: async () => [{ vendorKey, modelKey, labelZh: 'Lib Image', enabled: true, kind: 'image' }],
    healthAsync: async () => ({ ok: true, issues: [], byKind: [], counts: {} }),
  },
  projects: { list: async () => [] },
  assets: { list: async () => ({ items: [] }) },
  previewCache: { lookup: async (jobs: unknown[]) => jobs.map(() => ({ url: '/thumbnail/result.png' })) },
} as unknown as DesktopBridge
// Keep verification independent of the user's system clipboard.
Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { calls.push(text) } } })
await i18n.changeLanguage(params.has('en') ? 'en' : 'zh-CN')
const history = [1, 2].map(n => ({ id: 'prior-' + n, type: 'image' as const, url: location.origin + '/image/' + n + '.png', createdAt: n }))
const id = params.has('legacy') ? 'libtv' : '20261224093503401402429'
const error = '生图服务异常，积分将会在2小时内返还，请稍后重新生成 (taskId=' + id + ', kind=text_to_image)'
const target = createGenerationNode({ id: 'target', kind: 'image', x: 260, y: 155 })
canvas.getState().restoreSnapshot({
  nodes: [{ ...target, size, status: 'error', prompt: 'fixture', error, history, result: history[0],
    runs: [{ id: 'original', status: 'error', error, startedAt: 0, updatedAt: 1 }],
    meta: { modelKey, modelVendor: vendorKey, userResized: true, previewHeight: size.height } }],
  edges: [], groups: [], selectedNodeIds: [target.id],
})
const queue = useGenerationQueueStore.getState()
const batch = queue.enqueueBatch([[target.id]], captureGenerationOrigin(''))
queue.markRunning(batch, target.id, 'original')
queue.markSettled(batch, target.id, 'error', { error })
Object.assign(window, { refundFixture: { calls } })

export function App() {
  const node = canvas(state => state.nodes[0])
  const [opened, setOpened] = React.useState(false)
  return <MantineProvider forceColorScheme={params.has('dark') ? 'dark' : 'light'}>
    <div className="generation-canvas-v2__stage" style={{ position: 'fixed', inset: 0 }}>
      <BaseGenerationNode node={node} selected />
    </div>
    <button style={{ position: 'fixed', top: 10, right: 10 }} onClick={() => setOpened(true)}>Tasks</button>
    <TaskCenterPanel opened={opened} findNode={() => node} onClose={() => setOpened(false)} />
    <ConfirmDialogHost />
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
