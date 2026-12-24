import React from 'react'
import { useShallow } from 'zustand/react/shallow'
import { DisconnectedMentions, disconnectedMentionUrls } from '../../assets/disconnectedMentions'
import type { PromptMentionReference } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { ReferencePickerSource, type ChoiceSearch } from '../../assets/referencePickerSource'

export function NodeMentionScope({ node, references, children, search, loading = false }: {
  node: GenerationCanvasNode
  search?: ChoiceSearch
  loading?: boolean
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
  const source = React.useMemo(() => search ? { search, loading } : null, [search, loading])
  return <ReferencePickerSource.Provider value={source}>
    <DisconnectedMentions.Provider value={disconnected}>{children}</DisconnectedMentions.Provider>
  </ReferencePickerSource.Provider>
}
