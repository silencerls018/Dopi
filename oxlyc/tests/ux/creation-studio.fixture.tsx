import React from 'react'
import type { CreationAgentBridge, CreationAgentRequest } from '../../electron/shared/creationAgent'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import i18n from '../../src/i18n'
import { useDramaAnalysisContinuation as draft } from '../../src/workbench/generationCanvas/agent/dramaAnalysisContinuation'
import { openScriptScene } from '../../src/workbench/creation/openScriptScene'
import { parseDocumentScenes } from '../../src/workbench/creation/scriptStructure'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import CreationWorkspace from '../../src/workbench/creation/CreationWorkspace'
import { useWorkbenchStore as studio } from '../../src/workbench/workbenchStore'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore as project, hydrateProjectCanvases, serializeProjectCanvases } from '../../src/workbench/project/projectCanvasStore'
import { useNodeVisualTagMenu } from '../../src/workbench/generationCanvas/nodes/NodeVisualTagMenu'
import { createDefaultWorkbenchProjectPayload } from '../../src/workbench/project/projectRecordSchema'
import { normalizePayload } from '../../src/workbench/project/projectNormalize'

const params = new URLSearchParams(location.search)
await i18n.changeLanguage(params.get('lang') || 'zh-CN')
const dark = params.get('theme') !== 'light'
const projectId = 'creation-example'
setDesktopActiveProjectId(projectId)
const base = createDefaultWorkbenchProjectPayload()
const defaults = { ...base, generationCanvases: ['1-1','1-2','1-3'].map(id => ({
  id, name: id, createdAt: 1, updatedAt: 1, snapshot: base.generationCanvas,
})) }
const prompts: string[] = []
const conversations: CreationAgentRequest[] = []
let cancelTest: (() => void) | undefined
const agent: CreationAgentBridge = {
  run: async (req, handlers) => {
    conversations.push(req)
    if (req.message === '等待中') return new Promise((_, reject) => { cancelTest = () => reject(new Error('stopped')) })
    if (req.message.includes('画布')) {
      const canvas = await handlers?.queryCanvas?.({ kind: 'summary' })
      if (!canvas) throw new Error('missing canvas')
      return { text: '我会在当前画布放两张卡片，先留住这个镜头的光线和动作。', proposal: {
        canvasId: canvas.canvasId, actions: [
          { type:'create', kind:'text', title:'场记 · 末班车', prompt:'雨停之前，她必须决定是否上车。' },
          { type:'create', kind:'image', title:'远景 · 月台', prompt:'深蓝色的月台，雨水沿着玻璃慢慢流下，尽头亮起一盏暖黄的灯。' },
        ],
      } }
    }
    handlers?.onDelta?.('我想')
    return { text: req.reference ? '先拍她攥紧的车票，再让列车的声音从远处靠近。'
      : '我想让观众先听见雨声。\n\n镜头贴着湿漉漉的地面，**车站的灯一盏盏熄灭**。最后一盏灯下，站着一个拿着两张车票的人。' }
  },
  cancel: async () => { cancelTest?.() },
}
Object.assign(window, { oxlycDesktop: {
  creationAgent: agent,
  roleProfiles: { canvasTextApi: async () => params.has('writer') ? {
    choices: [{ vendorKey: 'stub', modelKey: 'stub', label: params.has('long') ? '示例文本模型 · long-2026-00000000000000000000000000000000' : '示例文本模型', available: true }],
    effective: { vendorKey: 'stub', modelKey: 'stub' }, selected: null,
  } : { choices: [], effective: null, selected: null } },
  tasks: {
    runTextStream: async ({ request }: { request: {prompt: string} }) => {
      prompts.push(request.prompt)
      return { streamId: 'example' }
    },
    onTextEvent: (_id: string, cb: (event: unknown) => void) => {
      const timer = window.setTimeout(() => cb({ type: 'done', result: {status: 'succeeded',
        raw: {choices: [{message:{content: prompts.at(-1)?.includes('Find additional scene boundaries')
          ? '{"cuts":[{"line":4,"reason":"parallel"},{"line":6,"reason":"time"}]}' : '林夏（低声）：听得见的话，就眨一下眼。'}}]}} }), 35)
      return () => clearTimeout(timer)
    },
  },
  script: { import: async () => ({ ok: true, text: '1-1 夜 外 港口\n灯光闪烁。', fileName: '港口.txt' }) },
  dramaAssets: { read: async () => ({ revision: 0, document: null }) },
}})
function load() {
  const payload = normalizePayload(JSON.parse(sessionStorage.getItem('creationFixture') || 'null') || defaults)
  studio.getState().setWorkbenchDocument(payload.workbenchDocument)
  canvas.getState().restoreSnapshot(hydrateProjectCanvases(projectId, payload))
  studio.getState().setWorkspaceMode('creation')
  studio.getState().setCreationAiCollapsed(!params.has('assistant'))
}
load()
Object.assign(window, { creationFixture: { studio, canvas, project, prompts, conversations, draft, open: (code: string) => {
  const scene = parseDocumentScenes(studio.getState().workbenchDocument).find(s => s.code === code)
  if (scene) openScriptScene(projectId, scene)
}, save: () => {
  sessionStorage.setItem('creationFixture', JSON.stringify({ ...base, ...serializeProjectCanvases(), workbenchDocument: studio.getState().workbenchDocument }))
} } })
function NodeMenu() {
  const nodeId = canvas(s => s.selectedNodeIds[0])
  const menu = useNodeVisualTagMenu({ nodeId })
  return <><button type="button" onContextMenu={menu.onContextMenu} data-target-node>{nodeId}</button>{menu.menu}</>
}
function App() {
  const generation = studio(s => s.workspaceMode === 'generation')
  return <MantineProvider forceColorScheme={dark ? 'dark' : 'light'}>
    <main className="workbench-shell" data-creation-background="starfield" style={{ width:'100%', height:'100vh', background:'var(--oxlyc-bg)' }}>
      <div style={{height:'100%'}} hidden={generation}><CreationWorkspace/></div>
      {generation && <NodeMenu/>}
    </main>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
