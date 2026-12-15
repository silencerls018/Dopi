import { projectDirById } from '../projects/repository'
import { adoptSceneBlockingImage, inspectSceneBlocking, projectBlockingImageUrls } from '../sceneBlocking/store'
import { inspectSceneForShot, previewLocalBlockingDraft } from '../sceneBlocking/prepare'
import { blockingDiagramUrls, protectShotReferences } from '../shared/blockingVideoReferences'
import type { CanvasEdge, CanvasNode, CanvasSnapshot } from './canvasGraph'
import { canvasShotUsage, hasReadyShotDiagramReference, resolveBlockingShot } from '../shared/blockingShot'
import type { SceneBlockingBridge } from '../shared/sceneBlocking'

export function projectShotCue(projectId: string, canvasId: string | undefined,
  shot: CanvasNode | readonly (string | undefined)[], sceneNodes: readonly CanvasNode[] = [], edges: readonly CanvasEdge[] = [], referenceShot?: CanvasNode) {
  if (!projectId || !canvasId) return ''
  if ('id' in shot && hasReadyShotDiagramReference(referenceShot ?? shot, sceneNodes, edges)) return ''
  const root = projectDirById(projectId)
  if (!root) return ''
  try {
    const state = inspectSceneForShot(root, { projectId, canvasId })
    return 'id' in shot ? canvasShotUsage(shot, sceneNodes, state).cue : resolveBlockingShot(state, shot)
  } catch { return '' } // A damaged or ambiguous optional scene plan cannot supply a trustworthy direction.
}

export function capabilityDiagramUrls(projectId: string, snapshot: CanvasSnapshot) {
  const root = projectDirById(projectId)
  let savedUrls: string[] = []
  if (root) {
    try { savedUrls = projectBlockingImageUrls(root, projectId) }
    catch { /* The canvas still identifies tagged diagrams when an optional plan cannot be read. */ }
  }
  return blockingDiagramUrls(savedUrls, snapshot.nodes)
}

export function protectCapabilityShotReferences(diagramUrls: readonly string[], prompt: string,
  extras: Record<string, unknown>, kind: string, vendor: string, edgeFrames: readonly string[],explicitDiagramUrls:readonly string[]=[]) {
  const archetype = extras.archetypeInput as Record<string, unknown> | undefined
  const imageFields = ['reference_image_urls', 'image_urls', 'reference_images', 'input_urls', 'referenceImageUrls', 'referenceImages',
    'images', 'reference_image', 'image_url', 'imageUrl']
  const images = explicitDiagramUrls.length && Array.isArray(extras.referenceImages) ? extras.referenceImages : [archetype, extras].flatMap(params => imageFields.map(key => params?.[key]))
    .map(value => typeof value === 'string' ? [value] : value)
    .find(value => Array.isArray(value) && value.length) as unknown[] | undefined
  const imageOrder = (images ?? []).filter((s): s is string => typeof s === 'string')
  const otherRefs = [archetype?.reference_audio_urls, archetype?.reference_video_urls, extras.referenceAudioUrls,
    extras.referenceVideoUrls, extras.reference_audio_urls, extras.reference_video_urls].some(value => Array.isArray(value) && value.length)
  // The headless graph flattens all reference-type edges into referenceImages. Preserve explicit frame semantics.
  return protectShotReferences(prompt, extras, { diagramUrls, explicitDiagramUrls, imageOrder, frames: edgeFrames, checkFrameParameters: true,
    minimumImages: kind === 'image_edit' || (kind === 'image_to_video' && !otherRefs) ? 1 : 0,
    imageLabel: vendor === 'sixhome' ? '图' : 'image' })
}

export function blockingImageBridge(projectId: string) {
  const root = projectDirById(projectId)
  if (!root) throw new Error('找不到站位图所属项目。')
  return { inspect: async request => inspectSceneBlocking(root, request), adoptImage: request => adoptSceneBlockingImage(root, request),
    previewLocalDraft: async ({ sceneId }) => previewLocalBlockingDraft(root, projectId, sceneId) } satisfies
    Pick<SceneBlockingBridge, 'inspect' | 'adoptImage'> & Pick<import('../shared/blockingGeneration').BlockingGenerationBridge, 'previewLocalDraft'>
}
