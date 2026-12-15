import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { DisconnectedMentions, disconnectedMentionUrls } from '../../assets/disconnectedMentions'
import type { PromptMentionReference } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

export function NodeMentionScope({ node, references, children }: {
  node: GenerationCanvasNode
  references: readonly PromptMentionReference[]
  children: React.ReactNode
}) {
  const missing = React.useMemo(() => disconnectedMentionUrls(node, references), [node, references])
  // Older projects can supply references by node ID or URL outside the numbered panel.
  const graph = useGenerationCanvasStore(useShallow(state => missing.length
    ? { nodes: state.nodes, edges: state.edges } : null))
  const disconnected = React.useMemo(() => {
    if (!graph) return missing
    return disconnectedMentionUrls(node, references, resolveGenerationReferences(node, graph))
  }, [graph, missing, node, references])
  return <DisconnectedMentions.Provider value={disconnected}>{children}</DisconnectedMentions.Provider>
}
