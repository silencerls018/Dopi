import React from 'react'
import { createRoot } from 'react-dom/client'
import PromptEditor from '../../src/workbench/assets/PromptEditor'
import { emptyBlockingFrame, type SceneBlockingBridge } from '../../electron/shared/sceneBlocking'
import { hydrateProjectCanvases } from '../../src/workbench/project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../src/workbench/project/projectRecordSchema'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { startShotReferenceSync } from '../../src/workbench/generationCanvas/shotReferenceSync'
import { ShotBlockingButton } from '../../src/workbench/generationCanvas/nodes/ShotBlockingButton'

const payload = createDefaultWorkbenchProjectPayload()
payload.generationCanvas.nodes = [{ id: 'shot', title: '镜头 01', kind: 'video', position: { x: 0, y: 0 },
  prompt: '[素材引用]\n球员素材。\n\n[镜头运动]\n中景。' }]
useGenerationCanvasStore.getState().restoreSnapshot(hydrateProjectCanvases('project', payload))
let description = '队长在入口'
let assigned = false
let updated = () => {}
const api = {
  inspect: async () => ({ readyA: false, readyB: false, sceneId: '01', record: { sceneId: '01', revision: 1,
    A: { ...emptyBlockingFrame(), description }, B: emptyBlockingFrame(), bindings: assigned ? { 'scene-default': 'A' } : {}, movement: '' } }),
  onChanged: (cb: Parameters<SceneBlockingBridge['onChanged']>[0]) => {
    updated = () => cb({ projectId: 'project', sceneId: '01', revision: 2 })
    return () => {}
  },
} as SceneBlockingBridge
Object.assign(window, { oxlycDesktop: { sceneBlocking: api } })
window.addEventListener('fixture:assign-blocking', () => { assigned = true; updated() })
window.addEventListener('fixture:update-blocking', () => { description = '队长已到长椅旁'; updated() })
startShotReferenceSync('project', api, () => true)
function Example() {
  const prompt = useGenerationCanvasStore(state => state.nodes.find(node => node.id === 'shot')!.prompt!)
  return <><div data-node-id="shot" style={{ position: 'relative', marginTop: 42, width: 360 }}>
    <ShotBlockingButton nodeId="shot" title="镜头 01" /><PromptEditor value={prompt} placeholder="镜头提示词" editable
    onChange={text => useGenerationCanvasStore.getState().updateNodePrompt('shot', text)} /></div><button>完成编辑</button></>
}
createRoot(document.getElementById('root')!).render(<Example />)
