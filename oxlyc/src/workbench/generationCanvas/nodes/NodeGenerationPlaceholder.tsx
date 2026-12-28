import { useHasFrameSourceEdge } from '../hooks/useNodeRelationships'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { canRunGenerationNode } from '../runner/generationRunController'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { PendingGenerationPlaceholder } from './render/CardCommon'
import { GenerationNodeInvitation } from './render/GenerationNodeInvitation'
import { useNodeDisplayPrompt } from './useNodeDisplayPrompt'

// Only a pending card needs to resolve a prompt preview or check upstream frames.
export function NodeGenerationPlaceholder({ node, inline, selected }: {
  node: GenerationCanvasNode
  inline: boolean
  selected: boolean
}) {
  const video = getGenerationNodeExecutionKind(node.kind) === 'video'
  const waitingUpstream = useHasFrameSourceEdge(node.id, video)
  const showDetails = inline ? waitingUpstream : !selected
  const needsFirstFrame = useGenerationCanvasStore(state => showDetails && video &&
    !canRunGenerationNode(node, { nodes: state.nodes, edges: state.edges }))
  const prompt = useNodeDisplayPrompt(showDetails && !needsFirstFrame ? node : undefined)
  if (!showDetails) return inline ? <GenerationNodeInvitation nodeId={node.id} mediaKind={video ? 'video' : 'image'} /> : null
  return <PendingGenerationPlaceholder needsFirstFrame={needsFirstFrame} waitingUpstream={waitingUpstream} prompt={prompt} />
}
