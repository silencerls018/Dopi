import i18n from '../../i18n'
import { useWorkbenchStore } from '../workbenchStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { requestCanvasChatFocusAfterSwitch } from '../generationCanvas/components/useCanvasChatFocus'
import { isCreationProjectReady } from './creationBackgroundTurn'
import { samePassage, type Passage } from './scriptLinks'

export type SelectionGenerationKind = 'image' | 'video'

export function openTarget(projectId: string, canvasId: string) {
  if (!projectId || !isCreationProjectReady(projectId) || useProjectCanvasStore.getState().projectId !== projectId ||
    !useGenerationCanvasStore.getState().isReady || !switchProjectCanvas(canvasId)) {
    throw new Error(i18n.t('creationAi.studio.stale'))
  }
}

export function revealScriptNode(projectId: string, canvasId: string, nodeId: string) {
  openTarget(projectId, canvasId)
  const canvas = useGenerationCanvasStore.getState()
  const node = canvas.nodes.find(n => n.id === nodeId)
  if (!node) throw new Error(i18n.t('creationAi.studio.stale'))
  canvas.selectNode(nodeId)
  const workbench = useWorkbenchStore.getState()
  workbench.setActiveCategoryId(node.categoryId || 'shots')
  workbench.setWorkspaceMode('generation')
  requestCanvasChatFocusAfterSwitch({ projectId, canvasId, kind: 'node', id: nodeId })
}

export function existingSelectionNode(passage: Passage, kind: SelectionGenerationKind, canvasId: string) {
  const project = useProjectCanvasStore.getState()
  const nodes = project.activeCanvasId === canvasId ? useGenerationCanvasStore.getState().nodes :
    project.canvases.find(item => item.id === canvasId)?.snapshot.nodes
  return useWorkbenchStore.getState().workbenchDocument.canvasLinks?.find(link =>
    link.canvasId === canvasId && samePassage(link, passage) && nodes?.some(n => n?.id === link.nodeId && n.kind === kind))
}

export function createNodeFromSelection(projectId: string, canvasId: string, passage: Passage, kind: SelectionGenerationKind) {
  openTarget(projectId, canvasId)
  const existing = existingSelectionNode(passage, kind, canvasId)
  if (existing) return revealScriptNode(projectId, canvasId, existing.nodeId)
  const label = i18n.t(kind === 'image' ? 'runtime.nodeRegistry.image.title' : 'runtime.nodeRegistry.video.title')
  const node = useGenerationCanvasStore.getState().addNode({
    kind, prompt: passage.text, title: passage.sceneCode ? passage.sceneCode + ' · ' + label : label,
  })
  const state = useWorkbenchStore.getState()
  const doc = state.workbenchDocument
  state.setWorkbenchDocument({ ...doc, canvasLinks: [...(doc.canvasLinks || []), { ...passage, canvasId, nodeId: node.id }] })
  revealScriptNode(projectId, canvasId, node.id)
}
