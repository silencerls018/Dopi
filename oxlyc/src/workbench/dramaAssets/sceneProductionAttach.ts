import i18n from '../../i18n'
import { applyMagicReferences } from '../generationCanvas/nodes/applyMagicReferences'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'
import { linkKnownCanvases } from '../../../electron/shared/drama/sceneCanvasLinks'
import { makeShotDirectory, orderedSceneProductionNodes, sceneShotReferences, sceneShotVersionAlternatives } from './sceneProductionShotModel'
import type { LibraryDocument } from './librarySession'

export type ShotAttachment = { projectId: string; sceneId: string; canvasId: string; nodeId: string; candidateKey: string; intentKey?: string; replaceUrl?: string }

export type ShotTarget = Pick<ShotAttachment, 'projectId' | 'sceneId' | 'canvasId' | 'nodeId'>

export function readSceneShotTarget({ projectId, sceneId, canvasId, nodeId }: ShotTarget, doc: LibraryDocument) {
  const project = useProjectCanvasStore.getState()
  if (project.projectId !== projectId || linkKnownCanvases(doc.library.scenes, project.canvases, doc.sceneCanvases)[sceneId] !== canvasId)
    throw new Error(i18n.t('runtime.sceneProduction.shotChanged'))
  const canvas = project.canvases.find(item => item.id === canvasId)
  const graph = useGenerationCanvasStore.getState()
  if (!canvas || !graph.isReady) throw new Error(i18n.t('runtime.sceneProduction.canvasNotReady'))
  const active = project.activeCanvasId === canvasId
  const source = active ? graph : canvas.snapshot
  const node = orderedSceneProductionNodes(source.nodes).find(item => item.id === nodeId)
  if (!node || node.locked || ['queued', 'running', 'recoverable'].includes(node.status || ''))
    throw new Error(i18n.t('runtime.sceneProduction.shotBusy'))
  const canvases = active ? project.canvases : project.canvases.map(entry => entry.id === project.activeCanvasId
    ? { ...entry, snapshot: graph.readDocumentSnapshot() } : entry)
  const directory = makeShotDirectory(doc, projectId)
  const model = sceneShotReferences(node, source.nodes, source.edges, canvas, canvases, sceneId, directory)
  return { node, model, cards: directory.cards, active }
}

export function attachSceneShotVersion(request: ShotAttachment, doc: LibraryDocument) {
  const { canvasId, nodeId, candidateKey, intentKey } = request
  const { model, cards, active } = readSceneShotTarget(request, doc)
  const intent = intentKey ? model.intents.find(item => item.key === intentKey) :
    request.replaceUrl ? model.intents.find(item => item.url === request.replaceUrl) : undefined
  if (intentKey && !intent) throw new Error(i18n.t('runtime.sceneProduction.referenceChanged'))
  const choices = request.replaceUrl ? sceneShotVersionAlternatives(model, cards, request.replaceUrl) : intent?.candidates ?? model.candidates
  const candidate = choices.find(item => item.key === candidateKey)
  if (!candidate) throw new Error(i18n.t('runtime.sceneProduction.versionChanged'))
  if (!active && !switchProjectCanvas(canvasId)) throw new Error(i18n.t('runtime.sceneProduction.cannotOpenCanvas'))
  const result = applyMagicReferences(nodeId, [{ ...(intent || { key: candidate.key, name: candidate.title, structured: false, occurrences: [] }),
    ...(request.replaceUrl && { url: request.replaceUrl }), candidates: [candidate] }])
  if (!result.connected && !result.already) throw new Error(i18n.t('runtime.sceneProduction.slotFull'))
  return result.connected ? i18n.t('runtime.sceneProduction.referenceAdded') : i18n.t('runtime.sceneProduction.alreadyConnected')
}
