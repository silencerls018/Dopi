import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/i18n'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import { toCatalogModelOptions } from '../../src/config/modelOptionMappers'
import { captureVoiceTarget, deliverVoiceDraft } from '../../src/workbench/assets/voiceDraftDelivery'
import { CanvasCategoryNavigation } from '../../src/workbench/generationCanvas/components/categoryNavigation/CanvasCategoryNavigation'
import { useCanvasChatFocus } from '../../src/workbench/generationCanvas/components/useCanvasChatFocus'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../src/workbench/project/projectRecordSchema'
import { restoreWorkbenchProjectPayload, setActiveWorkbenchProjectSaveTarget } from '../../src/workbench/project/workbenchProjectSession'
import { useWorkbenchStore as studio } from '../../src/workbench/workbenchStore'

const projectId = 'voice-delivery'
setDesktopActiveProjectId(projectId)
restoreWorkbenchProjectPayload(createDefaultWorkbenchProjectPayload(), projectId)
setActiveWorkbenchProjectSaveTarget({
  projectId, projectName: 'Voice delivery', canPersist: () => true, onSaved: () => {},
  saveProject: async () => { throw new Error('Unexpected disk write') },
})
studio.setState({ workspaceMode: 'creation' })
const spec = { id: 'eleven_v4', name: 'Eleven v4', capability: 'speech' }
const [option] = toCatalogModelOptions([{ modelKey: spec.id, vendorKey: 'elevenlabs', kind: 'audio', enabled: true,
  labelZh: spec.name, meta: { elevenLabs: spec } }])
const audit = {
  focused: [] as string[],
  deliver: () => deliverVoiceDraft(captureVoiceTarget(projectId)!, option, { id: 'uploaded-voice', name: '旁白' }),
  state: () => canvas.getState().nodes.map(node => [node.id, node.status, node.meta?.voice_id]),
}
Object.assign(window, { voiceDelivery: audit })

function Canvas() {
  const activeCategoryId = studio(state => state.activeCategoryId)
  const stageSizeRef = React.useRef({ width: 1000, height: 700 }), zoomRef = React.useRef(1)
  const animateViewportTo = React.useCallback(() => { audit.focused.push(canvas.getState().selectedNodeIds[0]) }, [])
  useCanvasChatFocus({ activeCategoryId, stageSizeRef, zoomRef, animateViewportTo })
  return <div className="generation-canvas-v2__main" style={{ position:'relative', height:700 }}>
    <div className="generation-canvas-v2__stage" style={{ position:'absolute', inset:0 }}>{activeCategoryId}</div>
    <CanvasCategoryNavigation />
  </div>
}

function Fixture() {
  const generation = studio(state => state.workspaceMode === 'generation')
  return <MantineProvider>{generation ? <Canvas /> : <button onClick={audit.deliver}>Use voice</button>}</MantineProvider>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
