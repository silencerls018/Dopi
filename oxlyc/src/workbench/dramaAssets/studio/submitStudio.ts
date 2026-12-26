import { activeDramaGenerationAssets, buildDramaGenerationPlan, dramaReferenceInputs, type DramaReferenceOverrides } from '../generation'
import { runPersistentDramaBatch, savedDramaBatchAssetIds } from '../generationBatchPersistence'
import type { DramaImageWriting } from '../generationWriting'
import type { LibraryDocument, LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import { bindDramaImage } from '../persistence'
import { lookRequirement } from '../../../../electron/shared/drama/characterLook'
import { wardrobePromptIssue } from '../../../../electron/shared/drama/wardrobeContext'
import type { DramaImageTarget } from '../promptRewrite'

/** A click in a dossier may spend on this card only. Upstream production is a separate, reviewed batch. */
export function studioPlan(projectId: string, doc: LibraryDocument, asset: DramaAsset, writing: DramaImageWriting,
  referenceOverrides?: DramaReferenceOverrides) {
  const inputs = dramaReferenceInputs(asset, doc.generation, referenceOverrides)
  const missing = inputs.find(input => !input.image?.url || input.image.projectId !== projectId)
  const scope = {
    projectId, assetIds: [asset.id], regenerateIds: [asset.id], referenceOverrides,
    reviewedWriting: new Map([[asset.id, writing]]), savedBatchAssetIds: savedDramaBatchAssetIds(doc),
  }
  if (missing) return { scope, reason: '缺少底图「' + missing.sourceName + '」，请先定稿或指定底图。' }
  if (asset.category === 'character' && asset.dependencies.length) {
    const suggestion = lookRequirement(asset, doc.library.assets)
    if (suggestion.issue && (!writing.prompt.trim() || writing.prompt.startsWith(suggestion.text) && !!suggestion.text)) {
      return { scope, reason: suggestion.issue }
    }
    const issue = wardrobePromptIssue(asset, writing.prompt, doc.library.assets, writing.negativePrompt)
    if (issue) return { scope, reason: issue }
  }
  if (!writing.prompt.trim()) return { scope, reason: '请先填写或生成提示词。' }
  if (doc.generation[asset.id]?.status === 'running') return { scope, reason: '上次任务尚未结束，请在资产管理中查看进度。' }
  const plan = buildDramaGenerationPlan(doc.library.assets, doc.generation, scope, activeDramaGenerationAssets(projectId))
  const ids = plan.waves.flat()
  return { scope, reason: plan.blocked[0]?.reason || (ids.length === 1 && ids[0] === asset.id ? '' : '请先处理依赖的素材。') }
}

export async function submitStudio(session: LibrarySession, doc: LibraryDocument, asset: DramaAsset,
  writing: DramaImageWriting, target: DramaImageTarget, references?: DramaReferenceOverrides) {
  if (session.snapshot().document !== doc) throw new Error('资产库已更新，请核对提示词和底图再生成。')
  const { scope, reason } = studioPlan(session.projectId, doc, asset, writing, references)
  if (reason) throw new Error(reason)
  const result = await runPersistentDramaBatch(session, {
    ...scope, assets: doc.library.assets, modelKey: target.modelKey, vendor: target.vendor,
    imageSettings: target.parameters, imagePromptLanguage: doc.imagePromptLanguage ?? 'en',
    readRecords: session.records, onUpdate: session.record, bindImage: bindDramaImage,
  })
  if (result.blocked.length) throw new Error(result.blocked[0].reason)
  if (result.failed.length) throw new Error('生成失败，请查看图片下方的任务说明。')
  if (result.partial.length) return '已收到部分图片，请检查任务详情。'
  return result.completed.length ? '生成完成，图片已保存在当前资产。' : '本次生成已停止。'
}
