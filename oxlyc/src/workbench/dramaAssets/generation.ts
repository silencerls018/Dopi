import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { missingImageStatus } from '../../../electron/shared/drama/missingImages'
import type { DramaAsset } from './model'
import { isRecoverableTimeoutError, type RecoverableTimeoutDetail } from '../generationCanvas/runner/recoverableTimeout'
import { wardrobeEditPrompt } from '../../../electron/shared/drama/wardrobeEdit'
import { characterLookDraft, lookRequirement } from '../../../electron/shared/drama/characterLook'
import { wardrobePromptIssue } from '../../../electron/shared/drama/wardrobeContext'
import { generateDramaImage, recoverDramaImage, DramaProviderFailure } from './generationTransport'
import { CatalogTaskFailure } from '../generationCanvas/runner/catalogTaskFailure'
import { creditRefundNotice } from '../observability/creditRefundNotice'
import { narrateCreditRefund } from '../observability/narrate'
import i18n from '../../i18n'
import { assetText } from './assetText'
import type { DramaImageRef } from './persistence'
import { resolveDramaImageWriting, type DramaImageWriting, type ImagePromptText } from './generationWriting'
import { singleBodyWriting } from './imagePromptBody'
import type { DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { parseGenerationVariantCount } from '../generationCanvas/nodes/generationVariantCount'
import { parameterGroup } from '../generationCanvas/nodes/groupedParameterModel'
import { dramaTurnaroundBase, isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'
import { directDramaImageWriting, dramaOutfitReferenceIssue, dramaReferenceInputs, type DramaReferenceOverrides } from './generationReferences'
import { registerWaitingDramaAssets } from './generationQueue'
import { activeDramaGenerationAssets, reserveAssets } from './generationActivity'
import { imageSubmissionOutcomeUnknown } from '../../../electron/shared/canvasImageReceipt'
import { dramaHistoryWithChoices } from './demoteDramaAsset'
import { regenerationImage } from './imageRegeneration'
export type { DramaImageRef } from './persistence'
export { activeDramaGenerationAssets, watchDramaGenerationAssets } from './generationActivity'
export { dramaOutfitPrompt, dramaReferenceInputs, dramaReferenceCount, type DramaReferenceOverrides, type DramaReferenceOverride } from './generationReferences'

type SourceImage = { sourceId: string | null; sourceName: string; mediaKey: string; pinned?: true; role?: 'outfit' }
type GenerationSettings = { modelKey?: string; vendor?: string; imageSettings?: Record<string, unknown>; includeTurnaroundNegative?: true }
type VariantReceipt = Pick<DramaGenerationRecord, 'status' | 'query' | 'pendingUrl' | 'pendingUrls' | 'error' | 'retrySameRun'> & { runId: string }
export type DramaGenerationRecord = {
  status: 'idle' | 'running' | 'ready' | 'review' | 'failed' | 'recoverable'
  selected?: DramaImageRef
  finalDemoted?: true
  provisional?: DramaImageRef
  history: DramaImageRef[]
  externalReferences?: Record<string, DramaImageRef>
  /** Inputs used for each delivered image, including candidates that have not been selected. */
  sourcesByImage?: Record<string, SourceImage[]>
  /** The fixed portrait used as the single reference for each turnaround sheet. */
  turnaroundSources?: Record<string, string>
  runTurnaroundSource?: string
  runSources?: SourceImage[]
  runReferences?: string[]
  runWriting?: DramaImageWriting
  runSettings?: GenerationSettings
  variantRuns?: VariantReceipt[]
  variantTotal?: number
  writingByImage?: Record<string, DramaImageWriting>
  editedPrompts?: Record<string, ImagePromptText>
  candidateOnly?: boolean
  runId?: string
  batchId?: string
  retrySameRun?: true
  query?: RecoverableTimeoutDetail
  pendingUrl?: string
  pendingUrls?: string[]
  error?: string
}
type Records = Record<string, DramaGenerationRecord>

export function dramaGenerationErrorText(record?: DramaGenerationRecord): string {
  const raw = record?.error ?? ''
  // A result URL is evidence of delivery by the provider. A query receipt alone only identifies the task.
  if (record && (record.status === 'recoverable' || record.status === 'running')) {
    if (record.pendingUrl) {
      let reason = assetText('图片尚未保存到项目')
      if (/timed?\s*out|超时/i.test(raw)) reason = assetText('下载图片超时')
      else if (/ENOSPC|磁盘空间不足|no space left/i.test(raw)) reason = assetText('项目所在磁盘空间不足，请先释放空间')
      else if (/EACCES|EPERM|EROFS/i.test(raw)) reason = assetText('项目目录无法写入，请检查磁盘和文件夹权限')
      else if (raw.includes('64 MB')) reason = assetText('图片超过单张 64 MB 的保存上限')
      return assetText('已收到本次任务的图片结果，{0}。点击「找回任务结果」继续保存。', reason)
    }
    if (record.query) {
      if (raw.includes('请在平台核对该次提交')) return assetText('服务商尚未返回可查询的任务号。请先在服务商平台核对这次提交，避免重复生成。')
      const reason = /登录|授权|认证/.test(raw) ? assetText('请先检查服务商的登录授权。') : ''
      return assetText('本次任务已提交，尚未确认出图结果。{0}点击「找回任务结果」查询原任务。', reason)
    }
  }
  const error = cleanDramaErrorText(raw)
  const refund = record?.status === 'failed' && creditRefundNotice(error, record.query?.taskId)
  if (refund) {
    const { reason, hint } = narrateCreditRefund(refund)
    const id = refund.taskId ? i18n.t('generationCommon.error.taskId', { id: refund.taskId }) : ''
    return [reason, hint, id].filter(Boolean).join(' · ')
  }
  // Older LibTV receipts stored the first 600 characters of a node dump, including the user's prompt.
  if (record?.query?.vendor !== 'libtv-live') return error
  const legacy = /^\s*\{\s*"nodeKey"\s*:\s*"([\w-]+)"[\s\S]*\s+\(taskId=libtv, kind=\w+\)$/u.exec(raw)
  if (!legacy) return error
  const json = raw.slice(0, raw.lastIndexOf('(taskId=libtv,')).trim()
  try {
    const reason = JSON.parse(json)?.data?.taskInfo?.failedReason
    if (typeof reason === 'string' && reason.trim()) return cleanDramaErrorText(reason.trim())
  } catch { /* A truncated receipt cannot tell us why the provider failed. */ }
  return assetText('这次生成没有收到图片。可在 LibTV 画布查看原节点（{0}）的任务详情。', legacy[1])
}

export function cleanDramaErrorText(message: string): string {
  return message.replace(/Error invoking remote method ['"][^'"\n]+['"]:\s*(?:Error:\s*)?/g, '')
    .replace(/https?:\/\/[^\s<>"']+/gi, '（服务地址）')
}

type Scope = { assetIds?: readonly string[]; regenerateIds?: readonly string[]; leadId?: string; pauseForLead?: boolean; reviewReferenceIds?: ReadonlySet<string>; writeMissingPrompts?: boolean; resumeBatchId?: string
  savedBatchAssetIds?: ReadonlySet<string>
  missingOnly?: boolean
  selectionOnly?: boolean
  reviewedWriting?: ReadonlyMap<string, DramaImageWriting>
  referenceOverrides?: DramaReferenceOverrides; outfitReferences?: DramaReferenceOverrides; outfitNotes?: Record<string, string>; projectId?: string
  assetPromptDrafts?: Record<string, string>; versionPromptAssetId?: string; retryOnly?: boolean
  turnaround?: { assetId: string; sourceMediaKey: string; prompt: string; negativePrompt?: string; fromVersion?: boolean } }
export type DramaGenerationPlan = { waves: string[][]; blocked: { id: string; reason: string }[]; pausedIds: string[] }

/** A terminal rejection may have a task ID. An uncertain submission must keep its original run and model. */
export function canRetryDramaAsset(record?: DramaGenerationRecord) {
  return record?.status === 'failed' && !record.retrySameRun && !record.pendingUrl && !record.pendingUrls?.length
    && !record.variantRuns?.some(variant => variant.status !== 'failed' || variant.retrySameRun || variant.pendingUrl || variant.pendingUrls?.length)
}

function replayableRun(record?: DramaGenerationRecord) {
  return !!record?.runId && (record.status === 'running' || !!record.retrySameRun)
}

export function canReviewDramaImages(record?: DramaGenerationRecord) {
  return !!record?.history?.length && record.status !== 'running' && record.status !== 'recoverable' &&
    ((!record.selected && record.status === 'review') || record.history.some(image => image.mediaKey !== record.selected?.mediaKey))
}

export function addDramaCandidate(history: DramaImageRef[], image: DramaImageRef): DramaImageRef[] {
  const index = history.findIndex(old => old.projectId === image.projectId && old.mediaKey === image.mediaKey)
  return index < 0 ? [image, ...history] : history.map((old, i) => i === index ? image : old)
}

export function setProvisionalDramaImage(record: DramaGenerationRecord, image?: DramaImageRef): DramaGenerationRecord {
  if (!image || (image.projectId === record.selected?.projectId && image.mediaKey === record.selected.mediaKey)) {
    return { ...record, provisional: undefined }
  }
  if (isFinalDramaTurnaround(record) || record.turnaroundSources?.[image.mediaKey]) throw new Error('请通过定稿选择正式资产图。')
  const provisional = record.history?.find(candidate => candidate.projectId === image.projectId && candidate.mediaKey === image.mediaKey)
  if (!provisional?.url || !provisional.mediaKey) throw new Error('该候选图已变更，请重新选择')
  return { ...record, provisional, status: record.status === 'idle' && !record.selected ? 'review' : record.status }
}

export function selectDramaImage(record: DramaGenerationRecord | undefined, image: DramaImageRef): DramaGenerationRecord {
  if (!image.url || !image.mediaKey) throw new Error('请先将图片保存到项目素材中')
  const pending = record?.status === 'running' || record?.status === 'recoverable'
  return {
    ...(pending ? record : {}), status: pending ? record.status : 'ready', selected: image, provisional: undefined, finalDemoted: undefined,
    externalReferences: record?.externalReferences,
    sourcesByImage: record?.sourcesByImage,
    turnaroundSources: record?.turnaroundSources,
    writingByImage: record?.writingByImage,
    editedPrompts: record?.editedPrompts,
    history: addDramaCandidate(dramaHistoryWithChoices(record), image),
  }
}

export function getStaleDramaAssets(assets: readonly DramaAsset[], records: Records): string[] {
  const stale: string[] = []
  for (const asset of assets) {
    const record = records[asset.id]
    if (asset.archived || !record?.selected) continue
    const original = record.sourcesByImage?.[record.selected.mediaKey]
    if (!original) continue // Imported images and older library files have no recorded lineage.
    const pinned = original.some(source => source.pinned && source.role !== 'outfit')
    const inputs = pinned && asset.dependencies.length <= 1 ? [] : dramaReferenceInputs(asset, records)
    const tracked = original.filter(source => !source.pinned)
    const sameInputs = tracked.length === inputs.length && tracked.every((previous, index) => {
      const now = inputs[index]
      return previous.sourceId === now.sourceId && (previous.sourceId !== null || previous.sourceName === now.sourceName)
        && previous.mediaKey === now.image?.mediaKey
    })
    if (!sameInputs) stale.push(asset.id)
  }
  return stale
}

function leadBase(asset: DramaAsset, scope: Scope) {
  return scope.reviewReferenceIds?.has(asset.id) || asset.id === scope.leadId || (asset.isLead && !asset.dependencies.some(link => link.sourceId))
}

export function buildDramaGenerationPlan(assets: readonly DramaAsset[], records: Records, scope: Scope & { editingLookId?: string } = {}, busy?: ReadonlySet<string>): DramaGenerationPlan {
  const active = new Map(assets.filter(isProductionAsset).map(asset => [asset.id, asset]))
  const selection = scope.selectionOnly ? new Set(scope.assetIds) : undefined
  const savedBatchReason = '已在保存的批次中，可返回资产库点「继续本批出图」'
  if (scope.turnaround) {
    const { assetId, sourceMediaKey, prompt } = scope.turnaround
    if (selection && !selection.has(assetId)) return { waves: [], blocked: [], pausedIds: [] }
    const record = records[assetId]
    const source = dramaTurnaroundBase(record)
    let reason = ''
    if (busy?.has(assetId)) reason = '该资产正在处理'
    else if (scope.savedBatchAssetIds?.has(assetId)) reason = savedBatchReason
    else if (active.get(assetId)?.identityReview) reason = '请先在全剧资产库核对这张卡的身份'
    else if (active.get(assetId)?.category !== 'character') reason = '请选择有效的角色资产'
    else if (!source?.url || !source.mediaKey || source.mediaKey !== sourceMediaKey) reason = '角色定稿底图已变化或缺失，请重新选择'
    else if (!prompt.trim()) reason = '请填写角色三视图提示词'
    else if (record.status === 'recoverable' || (record.status === 'running' && (record.query || record.runTurnaroundSource !== sourceMediaKey))) reason = '请先完成或找回已提交的任务'
    return { waves: reason ? [] : [[assetId]], blocked: reason ? [{ id: assetId, reason }] : [], pausedIds: [] }
  }
  const regenerating = new Set(scope.regenerateIds)
  if (scope.resumeBatchId) for (const id of scope.assetIds ?? []) {
    if (records[id]?.batchId === scope.resumeBatchId) regenerating.add(id)
  }
  const resumingTurnaround = (id: string) => records[id]?.status === 'running' && !!records[id].runTurnaroundSource
  const resumingInputs = (id: string) => replayableRun(records[id]) && !!records[id].runReferences
  const missingLooks = new Map<string, string>()
  const awaitingSources = new Set<string>()
  const dependencies = (asset: DramaAsset) => asset.identityReview || resumingTurnaround(asset.id) || resumingInputs(asset.id) ? []
    : dramaReferenceInputs(asset, records, scope.referenceOverrides).flatMap(link => !link.pinned && link.sourceId ? [link.sourceId] : [])
  function missingClosure(roots: readonly string[]) {
    const missing = new Set<string>()
    const stack = [...roots].reverse()
    while (stack.length) {
      const id = stack.pop()!
      const asset = active.get(id)
      if (missing.has(id) || !asset || (records[id]?.selected?.url && !regenerating.has(id))) continue
      // A dependency is not permission to redraw a candidate or replay a pending job.
      // Only explicitly resuming the batch which owns that job can continue it.
      if (scope.missingOnly && !(scope.resumeBatchId && records[id]?.batchId === scope.resumeBatchId) &&
          missingImageStatus(records[id], scope.projectId) !== 'missing') {
        awaitingSources.add(id)
        continue
      }
      missing.add(id)
      if (scope.missingOnly && busy?.has(id)) continue
      // Do not start paid prerequisites for a blocked look. Other assets can still proceed.
      if (asset.category === 'character' && asset.dependencies.length && id !== scope.editingLookId && !replayableRun(records[id]) &&
          !scope.reviewedWriting?.has(id) && scope.versionPromptAssetId !== id) {
        const note = scope.assetPromptDrafts?.[id] ?? scope.outfitNotes?.[id]
        const { issue } = lookRequirement(asset, assets, note, !!scope.outfitReferences?.[id])
        if (issue) {
          missingLooks.set(id, issue)
          continue
        }
      }
      // An explicit checklist permits reading other approved images, never producing an unchecked prerequisite.
      if (!selection && !scope.retryOnly && !scope.resumeBatchId && !scope.savedBatchAssetIds?.has(id)) stack.push(...dependencies(asset))
    }
    return missing
  }
  const planned = missingClosure(scope.assetIds ?? (selection ? [] : [...active.keys()]))
  const held = new Set<string>()
  const pauseSources = new Set([...planned].filter(id => !records[id]?.selected &&
    (records[id]?.status === 'review' || (scope.pauseForLead && leadBase(active.get(id)!, scope)))))
  for (const id of awaitingSources) pauseSources.add(id)
  let changed = true
  while (changed) {
    changed = false
    for (const id of planned) {
      if (!held.has(id) && !missingLooks.has(id) && dependencies(active.get(id)!).some(source => pauseSources.has(source) || held.has(source))) {
        held.add(id)
        changed = true
      }
    }
  }
  for (const id of planned) if (records[id]?.status === 'review' && !regenerating.has(id)) held.add(id)
  const pausedIds = [...held]
  const blocked = new Map<string, string>()
  const remaining = new Set(planned)
  const ready = new Set([...active.keys()].filter(id => records[id]?.selected?.url))
  const waves: string[][] = []
  for (const id of planned) {
    if (held.has(id)) { remaining.delete(id); continue }
    const asset = active.get(id)!
    const record = records[id]
    if (asset.identityReview) blocked.set(id, '请先在全剧资产库核对这张卡的身份')
    else if (scope.retryOnly && !canRetryDramaAsset(record)) blocked.set(id, '该资产已不是可重试的失败项')
    else if (busy?.has(id)) blocked.set(id, '该资产正在处理')
    else if (scope.savedBatchAssetIds?.has(id)) blocked.set(id, savedBatchReason)
    else if (record?.status === 'recoverable' || (record?.status === 'running' && record.query)) blocked.set(id, '请先找回已提交的任务')
    else if (resumingTurnaround(id) || resumingInputs(id)) continue
    else if (selection && dependencies(asset).some(source => active.has(source) && !selection.has(source) && !ready.has(source))) {
      blocked.set(id, '请先定稿所需底图，或将缺图的来源资产一起勾选。')
    }
    else if (missingLooks.has(id)) blocked.set(id, missingLooks.get(id)!)
    else {
      const inputs = dramaReferenceInputs(asset, records, scope.referenceOverrides, scope.outfitReferences)
      const outfitIssue = dramaOutfitReferenceIssue(inputs)
      const unverified = inputs.find(link => link.sourceId && active.get(link.sourceId)?.identityReview)
      const unavailable = inputs.find(link => {
        if (!link.pinned) return false
        if (!link.image?.mediaKey || !link.image.url || scope.projectId && link.image.projectId !== scope.projectId) return true
        if (link.ownVersion) {
          const version = regenerationImage(record, link.image.mediaKey)
          return link.sourceId !== id || link.role === 'outfit' || !version || version.projectId !== link.image.projectId || version.url !== link.image.url
        }
        return link.sourceId && (!active.has(link.sourceId) || records[link.sourceId]?.selected?.mediaKey !== link.image.mediaKey)
      })
      const missing = inputs.find(link => !link.pinned && (link.sourceId ? !active.has(link.sourceId) : !link.image?.url) ||
        selection && scope.projectId && link.image && link.image.projectId !== scope.projectId)
      if (unverified) blocked.set(id, '请先核对参考卡「' + unverified.sourceName + '」的身份')
      else if (outfitIssue) blocked.set(id, outfitIssue)
      else if (unavailable) blocked.set(id, unavailable.ownVersion ? '原图已变化或不可用，请重新选择'
        : unavailable.role === 'outfit' ? '本次选择的服装参考图已变化或不可用，请重新选择' : '本次选择的角色原型图已变化或不可用，请重新选择')
      else if (missing) blocked.set(id, '缺少来源资产：' + missing.sourceName)
      else if (scope.assetPromptDrafts?.[id] !== undefined && !scope.assetPromptDrafts[id].trim()) blocked.set(id, '请填写本次生图提示词，或恢复原文')
      else if (!scope.writeMissingPrompts && !scope.reviewedWriting?.get(id)?.prompt.trim() && scope.versionPromptAssetId !== id && !scope.assetPromptDrafts?.[id] && !(wardrobeEditPrompt(asset) ?? asset.prompt).trim() &&
        !(asset.category === 'character' && inputs.length && (scope.outfitNotes?.[id]?.trim() || scope.outfitReferences?.[id] || characterLookDraft(asset, assets)))) blocked.set(id, '缺少图片提示词')
    }
    if (blocked.has(id)) remaining.delete(id)
  }
  while (remaining.size) {
    const wave: string[] = []
    for (const id of remaining) {
      const deps = dependencies(active.get(id)!)
      if (deps.every(source => ready.has(source))) wave.push(id)
      else if (deps.some(source => blocked.has(source))) {
        blocked.set(id, '上游参考尚未就绪')
        remaining.delete(id)
      }
    }
    if (!wave.length) {
      for (const id of remaining) blocked.set(id, '参考依赖存在循环或上游尚未就绪')
      break
    }
    waves.push(wave)
    for (const id of wave) { remaining.delete(id); ready.add(id) }
  }
  return { waves, blocked: [...blocked].map(([id, reason]) => ({ id, reason })), pausedIds }
}

type LibraryIO = {
  projectId: string
  assets: readonly DramaAsset[]
  readRecords(): Records
  onUpdate(id: string, record: DramaGenerationRecord): void | Promise<void>
  bindImage(projectId: string, url: string, name: string): Promise<DramaImageRef>
}
export type BatchOptions = LibraryIO & Scope & GenerationSettings & {
  aspectByAsset?: import('./assetImageAspect').AssetAspectPatches
  imagePromptLanguage?: DramaPromptLanguage
  prepareWriting?: (assets: DramaAsset[]) => Promise<Map<string, DramaImageWriting>>
  onReady?: () => void
  onPrepared?: (ids: string[], writing: Map<string, DramaImageWriting>) => Promise<void>
}
export type DramaGenerationSummary = { completed: string[]; partial: string[]; failed: string[]; blocked: DramaGenerationPlan['blocked']; pausedIds: string[]; stoppedIds?: string[] }

const errorMessage = (error: unknown) => error instanceof Error ? error.message : String(error)

// Progress is asynchronous. Keep the latest choices and candidates edited in the inspector.
function withCurrentImages(io: LibraryIO, id: string, record: DramaGenerationRecord): DramaGenerationRecord {
  const current = io.readRecords()[id]
  if (!current) return record
  const history = record.runTurnaroundSource && current.selected?.mediaKey === record.runTurnaroundSource
    ? addDramaCandidate(current.history ?? [], current.selected) : current.history ?? []
  return { ...record, selected: current.selected, provisional: current.provisional, finalDemoted: current.finalDemoted,
    history, externalReferences: current.externalReferences,
    sourcesByImage: current.sourcesByImage, writingByImage: current.writingByImage, turnaroundSources: current.turnaroundSources, editedPrompts: current.editedPrompts }
}

function imageReceipt(result: string | string[]) {
  const urls = typeof result === 'string' ? [result] : result
  return { pendingUrl: urls[0], pendingUrls: urls.length > 1 ? urls : undefined }
}

async function deliverImages(io: LibraryIO, asset: DramaAsset, record: DramaGenerationRecord) {
  // A saved vendor result can be imported again without regenerating, including after restart.
  await io.onUpdate(asset.id, withCurrentImages(io, asset.id, { ...record, status: 'recoverable', error: undefined }))
  const images = new Map<string, DramaImageRef>()
  for (const url of record.pendingUrls ?? [record.pendingUrl!]) {
    const image = await io.bindImage(io.projectId, url, asset.name)
    if (image.projectId !== io.projectId) throw new Error('图片不属于当前项目')
    images.set(image.mediaKey, image)
  }
  const portraitKey = record.runTurnaroundSource
  if (portraitKey) {
    images.delete(portraitKey)
    if (!images.size) throw new DramaProviderFailure('供应商返回的图片与定稿底图相同，未收到新的三视图。')
  }
  const current = io.readRecords()[asset.id]
  const delivered = [...images.values()]
  const acceptSheet = !!portraitKey && !record.candidateOnly && delivered.length === 1 && !record.pendingUrls?.length
    && current?.selected?.mediaKey === portraitKey && current.selected.projectId === io.projectId && !isFinalDramaTurnaround(current)
  const acceptFirst = !portraitKey && !record.candidateOnly && !current?.selected && !current?.provisional && !current?.finalDemoted && delivered.length === 1
  const selected = acceptSheet || acceptFirst ? delivered[0] : current?.selected
  const turnaroundSources = portraitKey ? { ...current?.turnaroundSources } : current?.turnaroundSources
  const sourcesByImage = { ...current?.sourcesByImage }
  const writingByImage = record.runWriting ? { ...current?.writingByImage } : current?.writingByImage
  let history = current?.history ?? []
  if (current?.selected && portraitKey) history = addDramaCandidate(history, current.selected)
  for (const image of delivered) {
    if (turnaroundSources && portraitKey) turnaroundSources[image.mediaKey] ??= portraitKey
    history = addDramaCandidate(history, image)
    if (record.runSources) sourcesByImage[image.mediaKey] = record.runSources
    if (writingByImage && record.runWriting) writingByImage[image.mediaKey] ??= record.runWriting
  }
  await io.onUpdate(asset.id, { status: selected ? 'ready' : 'review', history,
    selected, provisional: acceptSheet ? undefined : current?.provisional, finalDemoted: selected ? undefined : current?.finalDemoted,
    externalReferences: current?.externalReferences,
    sourcesByImage, writingByImage, turnaroundSources, editedPrompts: current?.editedPrompts })
}

// The canvas fallback quantity uses separate paid tasks. Keep their receipts independent while
// appending every delivered image to the same history, including when another task has failed.
function variantIO(io: LibraryIO, group: DramaGenerationRecord, receipts: VariantReceipt[], runId: string): LibraryIO {
  return { ...io, async onUpdate(id, next) {
    const index = receipts.findIndex(item => item.runId === runId)
    const receipt: VariantReceipt = { runId, status: next.status, query: next.query ?? receipts[index]?.query,
      pendingUrl: next.pendingUrl, pendingUrls: next.pendingUrls, error: next.error, retrySameRun: next.retrySameRun }
    if (index < 0) receipts.push(receipt)
    else receipts[index] = receipt
    const outstanding = receipts.find(item => item.status === 'recoverable') ?? receipts.find(item => item.status === 'running')
    const delivered = receipts.some(item => item.status === 'ready' || item.status === 'review')
    const keepRunInputs = !!outstanding || !delivered || receipts.length < (group.variantTotal ?? 0) || receipts.some(item => item.status === 'failed')
    const errors = receipts.flatMap((item, i) => item.error ? [`第 ${i + 1} 份：${item.error}`] : [])
    const unsent = (group.variantTotal ?? receipts.length) - receipts.length
    if (unsent > 0) errors.push(`本批还有 ${unsent} 份尚未提交。`)
    await io.onUpdate(id, { ...next,
      status: outstanding?.status ?? (delivered ? next.selected ? 'ready' : 'review' : 'failed'),
      query: outstanding?.query, pendingUrl: outstanding?.pendingUrl, pendingUrls: outstanding?.pendingUrls,
      runId: outstanding?.runId, runWriting: keepRunInputs ? group.runWriting : undefined,
      runTurnaroundSource: keepRunInputs ? group.runTurnaroundSource : undefined,
      runSources: keepRunInputs ? group.runSources : undefined, runReferences: keepRunInputs ? group.runReferences : undefined,
      runSettings: keepRunInputs ? group.runSettings : undefined,
      candidateOnly: true, error: errors.length ? errors.join('\n') : undefined, variantRuns: [...receipts], variantTotal: group.variantTotal,
    })
  } }
}

async function submitAssetImage(io: LibraryIO, asset: DramaAsset, initial: DramaGenerationRecord,
  grantId: string, regenerate: boolean, replay: boolean): Promise<boolean> {
  const id = asset.id
  let record = withCurrentImages(io, id, initial)
  await io.onUpdate(id, record)
  let writes = Promise.resolve()
  try {
    const result = await generateDramaImage({
      projectId: io.projectId, asset, writing: record.runWriting, references: record.runReferences ?? [],
      turnaround: !!record.runTurnaroundSource,
      ...(replay && { replay: true }),
      ...(replay && record.runTurnaroundSource && !record.runSettings?.includeTurnaroundNegative && { replayLegacyTurnaround: true }),
      modelKey: record.runSettings?.modelKey, vendor: record.runSettings?.vendor, imageSettings: record.runSettings?.imageSettings,
      runId: record.runId!, grantId, regenerate,
      onQuery(query) {
        if (record.query?.taskId === query.taskId) return
        record = { ...record, query }
        const checkpoint = record
        writes = writes.then(() => io.onUpdate(id, withCurrentImages(io, id, checkpoint)))
        void writes.catch(() => {})
      },
    })
    record = { ...record, ...imageReceipt(result) }
    await writes
    await deliverImages(io, asset, record)
    return true
  } catch (error) {
    await writes.catch(() => {})
    const timeout = isRecoverableTimeoutError(error)
    const rejected = error instanceof DramaProviderFailure || error instanceof CatalogTaskFailure
    const ambiguous = !rejected && !record.query && !record.pendingUrl && imageSubmissionOutcomeUnknown(error)
    await io.onUpdate(id, withCurrentImages(io, id, { ...record, status: !rejected && (timeout || record.pendingUrl || record.query) ? 'recoverable' : 'failed',
      ...(ambiguous && { retrySameRun: true }),
      ...(rejected && { pendingUrl: undefined, pendingUrls: undefined }), query: timeout ? error.detail : record.query, error: errorMessage(error) }))
    return false
  }
}

/** Call from the confirmed generate action. A project owns its tasks even if the library is closed. */
export async function runDramaGenerationBatch(options: BatchOptions): Promise<DramaGenerationSummary> {
  const { projectId, assets, readRecords, turnaround } = options
  if (!projectId) throw new Error('请选择项目')
  const busy = activeDramaGenerationAssets(projectId)
  const plan = buildDramaGenerationPlan(assets, readRecords(), options, busy)
  // On resume, preserve the confirmed order even when completed prerequisites move later assets
  // into an earlier dependency wave. Stop at the first item that can no longer run.
  if (options.resumeBatchId && options.assetIds) {
    const schedulable = new Set(plan.waves.flat())
    const blockedIndex = options.assetIds.findIndex(id => !schedulable.has(id))
    const ordered = options.assetIds.slice(0, blockedIndex < 0 ? undefined : blockedIndex)
    plan.waves = ordered.length ? [ordered] : []
    if (blockedIndex >= 0 && !plan.blocked.some(item => item.id === options.assetIds![blockedIndex])) {
      plan.blocked.push({ id: options.assetIds[blockedIndex], reason: '资产或参考顺序已变化，请检查该项后继续。' })
    }
  }
  const summary: DramaGenerationSummary = { completed: [], partial: [], failed: [], blocked: [...plan.blocked], pausedIds: plan.pausedIds }
  const ids = plan.waves.flat()
  if (!ids.length) {
    if (plan.blocked.some(item => busy?.has(item.id))) throw new Error('所选资产正在处理')
    return summary
  }
  const release = reserveAssets(projectId, ids)
  const queue = registerWaitingDramaAssets(projectId, ids.filter(id => readRecords()[id]?.status !== 'running'), release)
  try {
    const byId = new Map(assets.map(asset => [asset.id, asset]))
    const recordsAtStart = readRecords()
    if (turnaround && dramaTurnaroundBase(recordsAtStart[turnaround.assetId])?.projectId !== projectId) {
      summary.blocked.push({ id: turnaround.assetId, reason: '角色定稿底图不属于当前项目' })
      return summary
    }
    const fresh = ids.filter(id => !replayableRun(recordsAtStart[id]))
    const reviewed = options.reviewedWriting
    if (reviewed && ids.some(id => !reviewed.get(id)?.prompt.trim())) throw new Error('资产范围已变化，请重新预览提示词。')
    const writing = reviewed ?? (turnaround || !fresh.length ? undefined : await options.prepareWriting?.(fresh.map(id => byId.get(id)!)))
    const language = options.imagePromptLanguage ?? 'en'
    const freshWriting = new Map<string, DramaImageWriting>()
    const imageSettings = options.imageSettings && 'negative_prompt' in options.imageSettings
      ? Object.fromEntries(Object.entries(options.imageSettings).filter(([key]) => key !== 'negative_prompt')) : options.imageSettings
    for (const id of fresh) {
      const asset = byId.get(id)!
      const saved = writing?.get(id)
      let text: DramaImageWriting
      if (saved) text = resolveDramaImageWriting(saved, language)
      else if (turnaround) text = resolveDramaImageWriting({
        prompt: turnaround.prompt, negativePrompt: turnaround.negativePrompt,
        profile: { mode: 'asset', source: turnaround.fromVersion ? '图片版本提示词' : '图片节点 · 人物三视图', fingerprint: '' },
      }, language)
      else text = directDramaImageWriting(asset, dramaReferenceInputs(asset, recordsAtStart, options.referenceOverrides, options.outfitReferences).length
        ? options.outfitNotes?.[id] : undefined, options.outfitReferences?.[id], assets, options.assetPromptDrafts?.[id], language)
      const issue = wardrobePromptIssue(asset, text.prompt, assets, text.negativePrompt)
      if (issue) throw new Error('「' + asset.name + '」' + issue)
      freshWriting.set(id, singleBodyWriting(text))
    }
    if (options.onPrepared) {
      const approved = new Map(freshWriting)
      for (const id of ids) {
        const text = recordsAtStart[id]?.runWriting ?? reviewed?.get(id)
        if (!approved.has(id) && text) approved.set(id, text)
      }
      await options.onPrepared(ids.filter(id => !queue.stopped.has(id)), approved)
    }
    options.onReady?.()
    const { mintSpendGrant } = await import('../api/taskApi')
    const quantity = parseGenerationVariantCount(String(options.imageSettings?.generationVariantCount ?? 1))
    const regenerateIds = new Set(turnaround ? [turnaround.assetId] : options.regenerateIds)
    execution: for (const wave of plan.waves) {
      const generate = async (id: string) => {
        queue.remove(id)
        if (queue.stopped.has(id)) return
        const asset = byId.get(id)!
        const records = readRecords()
        if (options.retryOnly && !canRetryDramaAsset(records[id])) {
          summary.blocked.push({ id, reason: '该资产已不是可重试的失败项' })
          return
        }
        const previous = records[id]
        const inSavedBatch = !!options.resumeBatchId && previous?.batchId === options.resumeBatchId
        if (options.missingOnly && !inSavedBatch && missingImageStatus(previous, projectId) !== 'missing') return
        if (previous?.selected?.url && !regenerateIds.has(id) && !inSavedBatch) return
        const continuingVariants = inSavedBatch && !!previous.variantRuns?.length
        const replay = replayableRun(previous) || continuingVariants
        const portrait = turnaround ? dramaTurnaroundBase(previous) : undefined
        if (turnaround && (!portrait?.url || portrait.mediaKey !== turnaround.sourceMediaKey || portrait.projectId !== projectId)) {
          summary.blocked.push({ id, reason: '角色定稿底图已变化，请重新选择' })
          return
        }
        const portraitKey = replay ? previous.runTurnaroundSource : portrait?.mediaKey
        const inputs = portraitKey ? [] : dramaReferenceInputs(asset, records, options.referenceOverrides, options.outfitReferences)
        const outfitIssue = !replay && dramaOutfitReferenceIssue(inputs)
        if (outfitIssue) { summary.blocked.push({ id, reason: outfitIssue }); return }
        const missing = inputs.filter(input => !input.image?.url)
        if (missing.length && !(replay && previous.runReferences)) {
          if (missing.every(input => input.sourceId && (records[input.sourceId]?.status === 'review' || summary.pausedIds.includes(input.sourceId)))) summary.pausedIds.push(id)
          else summary.blocked.push({ id, reason: '上游参考尚未就绪' })
          return
        }
        // After an interruption before the query receipt was saved, reuse the same submission key.
        const runWriting = replay ? previous.runWriting ?? reviewed?.get(id) : freshWriting.get(id)
        const frame = options.aspectByAsset?.[id]
        const runSettings = (replay && previous.runSettings) || { modelKey: options.modelKey, vendor: options.vendor,
          imageSettings: frame ? { ...imageSettings, ...frame } : imageSettings }
        const sheetCandidatesOnly = !!portraitKey && (isFinalDramaTurnaround(previous) || Object.entries(runSettings.imageSettings ?? {})
          .some(([key, value]) => parameterGroup({ key }) === 'count' && Number(value) > 1))
        const base: DramaGenerationRecord = { status: 'running', history: previous?.history ?? [], runSettings, runWriting, runTurnaroundSource: portraitKey,
          variantTotal: replay ? previous.variantTotal : quantity > 1 ? quantity : undefined,
          runReferences: (replay && previous.runReferences) || (portrait ? [portrait.url] : [...new Set(inputs.map(input => input.image!.url))]),
          runSources: replay ? previous.runSources : portraitKey ? previous?.sourcesByImage?.[portraitKey] : inputs.flatMap(input => input.image
            ? [{ sourceId: input.sourceId, sourceName: input.sourceName, mediaKey: input.image.mediaKey, ...(input.pinned && { pinned: input.pinned }),
                ...(input.role && { role: input.role }) }] : []),
          candidateOnly: replay ? previous.candidateOnly : quantity > 1 || sheetCandidatesOnly ||
            (!portraitKey && (previous?.status === 'review' || (!!options.pauseForLead && leadBase(asset, options)))) }
        const variants = replay ? previous.variantRuns?.slice() : quantity > 1 ? [] : undefined
        let succeeded = true
        // An interrupted request resumes only its original intent, even if the newly opened panel has other defaults.
        const count = continuingVariants ? previous.variantTotal ?? quantity : replay ? 1 : quantity
        let grantId: string
        try {
          grantId = await mintSpendGrant([id], count)
        } catch (error) {
          // The batch is already saved. Only a fresh request is known to have never reached the provider.
          if (!replay) await options.onUpdate(id, withCurrentImages(options, id, {
            ...base, status: 'failed', error: errorMessage(error),
          }))
          throw error
        }
        for (let index = 0; index < count; index++) {
          const prior = continuingVariants ? variants?.[index] : undefined
          if (prior?.status === 'ready' || prior?.status === 'review') continue
          const replaySlot = continuingVariants ? !!prior && (prior.status === 'running' || !!prior.retrySameRun) : replay
          const runId = replaySlot ? prior?.runId ?? previous.runId! : crypto.randomUUID()
          if (prior && variants && !replaySlot) variants[index] = { status: 'running', runId }
          const io = variants ? variantIO(options, base, variants, runId) : options
          const ok = await submitAssetImage(io, asset, { ...base, runId },
            grantId, regenerateIds.has(id) || index > 0, replaySlot)
          if (!ok) {
            succeeded = false
            break
          }
        }
        if (variants?.some(item => item.status === 'ready' || item.status === 'review') &&
          (variants.length < (base.variantTotal ?? 0) || variants.some(item => item.status !== 'ready' && item.status !== 'review'))) summary.partial.push(id)
        else if (succeeded) summary.completed.push(id)
        else summary.failed.push(id)
      }
      for (const id of wave) {
        const blocked = summary.blocked.length + summary.pausedIds.length
        await generate(id).finally(() => release(id))
        if (summary.failed.length || summary.partial.length ||
          (options.resumeBatchId && summary.blocked.length + summary.pausedIds.length > blocked)) break execution
      }
    }
    if (queue.stopped.size) summary.stoppedIds = [...queue.stopped]
    return summary
  } finally { queue.finish(); ids.forEach(release) }
}

async function recoverAssetImage(io: LibraryIO, asset: DramaAsset, record: DramaGenerationRecord) {
  if (!record.pendingUrl && !record.query) throw new Error('该资产没有可以找回的任务')
  let latest = record
  try {
    const query = record.query
    if (!record.pendingUrl || !query?.taskId?.trim() || !query.vendor?.trim()) {
      if (!record.pendingUrl) latest = { ...record, ...imageReceipt(await recoverDramaImage(io.projectId, asset, query!, record.runWriting)) }
      await deliverImages(io, asset, latest)
      return
    }

    // Keep images already downloaded during this attempt when a sibling link has expired.
    const downloaded = new Map<string, DramaImageRef>()
    let expiredUrl: string | undefined
    const delivery: LibraryIO = { ...io, async bindImage(projectId, url, name) {
      const saved = downloaded.get(url)
      if (saved) return saved
      try {
        const image = await io.bindImage(projectId, url, name)
        downloaded.set(url, image)
        return image
      } catch (error) {
        if (/^https?:\/\//i.test(url) && /\bHTTP\s+(?:401|403|404|410)\b/i.test(errorMessage(error))) expiredUrl = url
        throw error
      }
    } }
    try {
      await deliverImages(delivery, asset, record)
      return
    } catch (error) {
      if (!expiredUrl) throw error
    }

    // A failed refresh cannot invalidate a previous successful result or its other URLs.
    const result = await recoverDramaImage(io.projectId, asset, query, record.runWriting).catch(error => {
      throw new Error('查询原任务的新图片链接失败：' + errorMessage(error))
    })
    const urls = typeof result === 'string' ? [result] : result
    const previous = record.pendingUrls ?? [record.pendingUrl]
    if (new Set(urls).size < new Set(previous).size || urls.includes(expiredUrl)) {
      throw new Error('原任务暂未返回完整可用的新图片链接，已保留此前的回执。')
    }
    latest = { ...record, ...imageReceipt(urls) }
    await deliverImages(delivery, asset, latest)
  } catch (error) {
    const rejected = error instanceof DramaProviderFailure || error instanceof CatalogTaskFailure
    await io.onUpdate(asset.id, withCurrentImages(io, asset.id, {
      ...latest, status: rejected ? 'failed' : 'recoverable', ...(rejected && { pendingUrl: undefined, pendingUrls: undefined }), error: errorMessage(error),
    }))
    throw error
  }
}

/** Re-import a saved result or query the same vendor tasks without a new spend authorization. */
export async function recoverDramaGeneration(options: LibraryIO & { assetId: string }): Promise<void> {
  const { projectId, assetId } = options
  if (!projectId) throw new Error('请选择项目')
  if (activeDramaGenerationAssets(projectId)?.has(assetId)) throw new Error('该资产正在处理，请稍后再试')
  const asset = options.assets.find(item => item.id === assetId && !item.archived)
  const record = options.readRecords()[assetId]
  if (!asset || record?.status === 'ready' || record?.status === 'review') return
  if (!record) throw new Error('该资产没有可以找回的任务')
  const release = reserveAssets(projectId, [assetId])
  try {
    if (!record.variantRuns?.length) return await recoverAssetImage(options, asset, record)
    const receipts = record.variantRuns.slice()
    const errors: string[] = []
    for (const receipt of record.variantRuns) {
      if (!receipt.pendingUrl && !receipt.query || receipt.status !== 'running' && receipt.status !== 'recoverable') continue
      const io = variantIO(options, record, receipts, receipt.runId)
      try { await recoverAssetImage(io, asset, { ...record, ...receipt, query: receipt.query,
        pendingUrl: receipt.pendingUrl, pendingUrls: receipt.pendingUrls, variantRuns: undefined }) }
      catch (error) { errors.push(errorMessage(error)) }
    }
    if (errors.length) throw new Error(errors.join('\n'))
  } finally { release(assetId) }
}
