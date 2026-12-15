import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore as project } from '../../src/workbench/project/projectCanvasStore'
import '../../src/workbench/generation/generationWorkspace.css'

// Supply the normal canvas portal parent, even though the shared fixture mounts the canvas alone.
const viewport = document.createElement('div')
viewport.className = 'workbench-generation__canvas'
viewport.style.cssText = 'position:fixed;inset:0'
document.body.append(viewport)
viewport.append(document.getElementById('root')!)

// A synthetic half-size preview. Crop coordinates must refer to the full source, never this bitmap.
const preview = document.createElement('canvas')
preview.width = 800
preview.height = 400
const brush = preview.getContext('2d')!
brush.fillStyle = '#18384a'
brush.fillRect(0, 0, 800, 400)
brush.fillStyle = '#e09680'
brush.fillRect(200, 100, 400, 200)
const url = preview.toDataURL('image/png')
type Target = { token: string; projectId: string; canvasId: string }
type Capture = { id: string; token: string; url: string; width: number; height: number }
type Commit = { id: string; region: { sx: number; sy: number; sw: number; sh: number } | null }
const listeners = new Set<(shot: Capture) => void>()
const audit = {
  target: null as Target | null,
  discarded: [] as string[],
  commits: [] as Commit[],
  leakedPreview: false,
  emit(id: string, overrideToken?: string) {
    const token = overrideToken ?? audit.target?.token
    if (!token || listeners.size !== 1) throw new Error('Expected one active screenshot destination')
    for (const listener of listeners) listener({ id, token, url, width: 1600, height: 800 })
  },
  change(projectId: string, activeCanvasId: string) {
    setDesktopActiveProjectId(projectId)
    project.setState({ projectId, activeCanvasId })
  },
}
const screenshot = {
  async setTarget(next: Target | null) { audit.target = next; return { ok: true } },
  onCaptured(cb: (shot: Capture) => void) { listeners.add(cb); return () => listeners.delete(cb) },
  onDenied: () => () => {},
  onFailed: () => () => {},
  async discard(id: string) { audit.discarded.push(id); return { ok: true } },
  async commit(request: Commit) {
    audit.commits.push(structuredClone(request))
    if (request.id === 'failure') throw new Error('Mock asset write failed')
    return { url: `oxlyc-local://asset/${audit.target?.projectId}/assets/${request.id}.png` }
  },
}

// Attach only the screenshot bridge before the shared fixture's first React mount.
Object.defineProperty(window, 'oxlycDesktop', {
  configurable: true,
  set(bridge: DesktopBridge) {
    Object.defineProperty(window, 'oxlycDesktop', { value: { ...bridge, screenshot }, configurable: true, writable: true })
  },
})
canvas.subscribe(state => state.nodes, nodes => {
  if (nodes.some(node => /^(?:data:|blob:)/.test(node.result?.url || ''))) audit.leakedPreview = true
})
setDesktopActiveProjectId('interaction-fixture')
Object.assign(window, { shotTest: audit })
await import('./canvas-node-interactions.fixture')
