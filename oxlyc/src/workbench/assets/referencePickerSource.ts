import React from 'react'
import { useWorkspaceFiles } from '../workspace/useWorkspaceFiles'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { asMentionLibraryAsset, type MentionLibraryAsset } from '../generationCanvas/nodes/mentionCandidates'
import { audioClassificationKey, useAudioClassifications } from './audioClassifications'
import { flattenWorkspaceFiles, workspaceNodeToAssetRef } from './assetTypes'
import type { ReferenceChoice } from './referencePickerModel'

export type ChoiceSearch = (query: string, insideAssetSection?: boolean, extra?: readonly MentionLibraryAsset[]) => ReferenceChoice[]
export const ReferencePickerSource = React.createContext<{ search: ChoiceSearch; loading: boolean } | null>(null)

// Only open popovers subscribe to the file tree and graph. A file outside the managed
// asset folders should still be selectable from both entrances, including older projects.
export function useReferencePickerSource(fallback: ChoiceSearch, inSection = false) {
  const context = React.useContext(ReferencePickerSource)
  const projectId = useProjectCanvasStore(s => context ? s.projectId : null)
  const files = useWorkspaceFiles(projectId)
  const tags = useAudioClassifications(projectId)
  const names = useProjectCanvasStore(s => context ? s.audioAssetNames : undefined)
  const nodes = useGenerationCanvasStore(s => context ? s.nodes : null)
  const edges = useGenerationCanvasStore(s => context ? s.edges : null)
  const canvases = useProjectCanvasStore(s => context ? s.canvases : null)
  const extras = React.useMemo(() => {
    if (!projectId) return []
    return flattenWorkspaceFiles(files.items).flatMap(file => {
      const asset = workspaceNodeToAssetRef(file, projectId)
      if (!asset) return []
      if (asset.kind === 'audio') asset.name = names?.[asset.renderUrl] || asset.name
      return [asMentionLibraryAsset(asset)]
    })
  }, [files.items, projectId, names])
  const source = context?.search
  const search = React.useCallback((query: string) => {
    if (!source || !nodes || !edges || !canvases) return fallback(query, inSection)
    const items = source(query, inSection, extras)
    if (!projectId || !Object.keys(tags).length) return items
    return items.map(item => {
      if (item.assetKind !== 'audio') return item
      const key = audioClassificationKey({ renderUrl: item.url }, projectId)
      return Object.prototype.hasOwnProperty.call(tags, key) ? { ...item, audioTag: tags[key] ?? undefined } : item
    })
    // Node search reads the latest graph at invocation, including after an async generation.
  }, [source, fallback, inSection, extras, projectId, tags, nodes, edges, canvases])
  return { search, projectId, loading: files.loading || !!context?.loading }
}
