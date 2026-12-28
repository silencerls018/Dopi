import React from 'react'
import { getDesktopBridge } from '../desktop/bridge'
import { lazyWithChunkBoundary } from '../ui/chunkBoundary'
import { useCrewCanvasDelivery } from './creation/useCrewCanvasDelivery'
import { DramaConversationEntry } from './dramaAssets/DramaConversationEntry'
import { useBlockingCanvasDelivery } from './dramaAssets/useBlockingCanvasDelivery'
import { useFollowDramaCardReferences } from './generationCanvas/followDramaCardReferences'
import GenerationCanvasEntry from './generationCanvas/loading/GenerationCanvasEntry'
import { startShotReferenceSync } from './generationCanvas/shotReferenceSync'
import { useGenerationCanvasStore } from './generationCanvas/store/generationCanvasStore'
import WorkbenchShell from './WorkbenchShell'

const CanvasAssistantEntry = lazyWithChunkBoundary(
  'AI 助手入口',
  () => import('./generationCanvas/components/CanvasAssistantEntry'),
)

type Props = Omit<React.ComponentProps<typeof WorkbenchShell>, 'generation' | 'generationAi' | 'generationAiLayout'>

// Keep project delivery and reference subscriptions above the workspace tabs.
// Hiding the canvas, assistant, or asset library must not pause these services.
export default function ProjectWorkbench(props: Props): React.JSX.Element {
  const projectId = props.projectId ?? ''
  const collapsed = useGenerationCanvasStore(state => state.generationAiCollapsed)
  useCrewCanvasDelivery(projectId)
  useFollowDramaCardReferences(projectId)
  useBlockingCanvasDelivery(projectId)
  React.useEffect(() => {
    const api = getDesktopBridge()?.sceneBlocking
    if (projectId && api) return startShotReferenceSync(projectId, api)
  }, [projectId])

  return (
    <>
      <WorkbenchShell
        {...props}
        generation={<GenerationCanvasEntry />}
        generationAiLayout={collapsed ? 'overlay' : 'sidebar'}
        generationAi={
          <React.Suspense fallback={null}>
            <CanvasAssistantEntry defaultCollapsed />
          </React.Suspense>
        }
      />
      {projectId && <DramaConversationEntry key={projectId} projectId={projectId} />}
    </>
  )
}
