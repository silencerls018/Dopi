import { applyMagicReferences } from '../generationCanvas/nodes/applyMagicReferences'
import { switchProjectCanvas } from '../project/projectCanvasStore'
import type { LibraryDocument } from './librarySession'
import { sceneFinalReferenceChoices, type SameImage, type SceneFinalReferenceChoice } from './sceneFinalReferenceChoices'
import { readSceneShotTarget, type ShotTarget } from './sceneProductionAttach'

type BatchRequest = ShotTarget & { choices: readonly SceneFinalReferenceChoice[] }

function checkedBatch(request: BatchRequest, doc: LibraryDocument, sameImage?: SameImage) {
  const { node, model, cards, active } = readSceneShotTarget(request, doc)
  const current = sceneFinalReferenceChoices(node, model, cards, request.sceneId, sameImage)
  if (!current.length || current.length !== request.choices.length || current.some(({ intentKey, candidateKey, url }, i) =>
    request.choices[i]?.intentKey !== intentKey || request.choices[i]?.candidateKey !== candidateKey || request.choices[i]?.url !== url))
    throw new Error('镜头引用、定稿图或模型设置已变化，请重新核对。')
  const intents = current.map(choice => {
    const intent = model.intents.find(item => item.key === choice.intentKey)!
    const candidate = intent.candidates.find(item => item.key === choice.candidateKey)!
    return { ...intent, candidates: [candidate] }
  })
  return { active, intents }
}

/** Check the inactive snapshot before switching, then validate the live graph. One gesture, one undo. */
export function attachSceneFinalReferences(request: BatchRequest, doc: LibraryDocument, sameImage?: SameImage) {
  let batch = checkedBatch(request, doc, sameImage)
  if (!batch.active) {
    if (!switchProjectCanvas(request.canvasId)) throw new Error('无法进入关联画布。')
    batch = checkedBatch(request, doc, sameImage)
    if (!batch.active) throw new Error('画布已变化，请重新选择镜头。')
  }
  const result = applyMagicReferences(request.nodeId, batch.intents)
  if (!result.connected && !result.already) throw new Error('未能接入定稿图，请进入镜头核对参考图和模型设置。')
  const count = result.connected + result.already
  return result.failed ? '已接入 ' + count + ' 张定稿图，剩余 ' + result.failed + ' 张请进入镜头核对。'
    : '已接入 ' + count + ' 张定稿图，可在场次画布撤销。'
}
