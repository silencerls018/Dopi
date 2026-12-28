import { assetIssue, assetText } from './assetText'
import { includedProps, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { generationPromptRows } from './generationPromptRows'
import { noSavedPromptDrafts, useGenerationTextDrafts } from './useGenerationTextDrafts'
import React from 'react'
import { GenerationImageSettings } from './GenerationImageSettings'
import { IconAdjustmentsHorizontal, IconPhoto, IconStack2 } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { useCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { activeDramaGenerationAssets, buildDramaGenerationPlan, canRetryDramaAsset, cleanDramaErrorText, dramaGenerationErrorText, dramaReferenceCount, type DramaReferenceOverrides } from './generation'
import { runPersistentDramaBatch, savedDramaBatchAssetIds } from './generationBatchPersistence'
import { notesForOutfitPhotos, rawDirectDramaImageWriting, planDramaPromptWriting, dramaReferenceInputs } from './generationReferences'
import { BatchAssetReferences, BatchReferenceSummary, type BatchReferenceProps } from './BatchAssetReferences'
import { BatchAssetThumb, GenerationIssues, GenerationTargets, GenerationWaves } from './GenerationTargets'
import { GenerationActions } from './GenerationActions'
import { studioDirection, verbatimDirection } from './studioDirection'
import { currentImageOption, imageVersionWriting } from './imageRegeneration'
import { useImageRetouch } from './useImageRetouch'
import { StudioImagePrompt } from './StudioImagePrompt'
import { StudioBody, StudioHeader, StudioOrder } from './AssetGenerationStudio'
import { buildCharacterGroups, type CharacterGroup } from './characterLooks'
import { ProjectGenerationScope } from './ProjectGenerationScope'
import { groupProjectGenerationScope } from './generationScopeGroups'
import { assetNeedsWriting } from './model'
import { bindDramaImage, type DramaImageRef } from './persistence'
import { useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from './librarySession'
import { followProject, PromptSkillPicker } from './PromptSkillPicker'
import { applyDramaNegativePrompt, prepareDramaImageWriting, resolveDramaImageWriting, storeDramaSkillPrompt, withGenerationDesign, type DramaImageWriting, type StoredImagePrompt } from './generationWriting'
import { GenerationPromptFields } from './GenerationPromptFields'
import { DramaWritingPreview } from './DramaWritingPreview'
import { SavedGenerationPrompts } from './SavedGenerationPrompts'
import { activeSavedGenerationPromptWriting, readSavedGenerationPrompt, reusableSavedSkillWriting, updateSavedGenerationPromptDraft, type SavedGenerationPromptSource } from './savedGenerationPromptDraft'
import { imagePromptBody } from './imagePromptBody'
import { DramaExecutionPicker } from './DramaExecutionPicker'
import { canvasExecutionChoice, dramaExecutionLabel, type DramaExecutionSelection } from './dramaExecutionSelection'
import { comfyWorkflowTakesPrompt } from '../generationCanvas/runner/promptRequirement'
import { useDramaImageParameters } from './useDramaImageParameters'
import { frameStudioDraft, framedWriting } from './assetImageAspect'
import { DramaPreviewImage } from './DramaPreviewImage'
import { canSubmitDramaGenerationReview, getDramaGenerationPreviews, inspectDramaSubmission, previewForTarget, reviewImageWriting } from './generationPreviewSession'
import { generationSelectionOnly } from './generationPreviewTarget'
import { PromptRevisionContext, useRevisionController } from './PromptRevisionContext'
import { isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'
import { assetPromptSources, existing, overviewWritingMode, templateSource } from './assetPromptSources'
import './generationPanel.css'

export type TurnaroundDraft = { assetId: string; source: DramaImageRef; prompt: string; negativePrompt?: string; fromVersion?: boolean }

export function GenerationPanel({
  doc,
  session,
  initialIds,
  force,
  retryOnly = false,
  selectionOnly = false,
  projectMissing,
  characterGroups,
  turnaround,
  onTurnaroundChange,
  versionPrompt: requestedPrompt,
  studioSeed,
  close,
  started,
  notify,
}: {
  doc: LibraryDocument
  session: LibrarySession
  initialIds: string[]
  force: boolean
  retryOnly?: boolean
  selectionOnly?: boolean
  projectMissing: boolean
  characterGroups: CharacterGroup[]
  turnaround?: TurnaroundDraft
  onTurnaroundChange: (draft: TurnaroundDraft) => void
  versionPrompt?: StoredImagePrompt
  studioSeed?: import('./studio/recipe').StudioGenerationSeed
  close: () => void
  started: (assetNames: string) => void
  notify: (message: string) => void
}) {
  const language = doc.imagePromptLanguage ?? 'en'
  const target = { initialIds, force, retryOnly, projectMissing, selectionOnly, versionPrompt: requestedPrompt, imagePromptLanguage: language }
  const previews = getDramaGenerationPreviews(session.projectId).forTarget(target)
  const state = React.useSyncExternalStore(previews.subscribe, previews.snapshot)
  const preview = previewForTarget(state, turnaround ? undefined : target)
  const active = useActiveDramaGenerationAssets(session.projectId)
  const restored = preview.context
  const [showSettings, setShowSettings] = React.useState(!!restored && !restored.overview)
  const overview = projectMissing && !showSettings
  const review = restored ? preview.review : undefined
  const inlineReview = !!review && !review.projectPlan
  const writingInProgress = !!restored && preview.status === 'running'
  const [ids, setIds] = React.useState(restored?.ids ?? initialIds)
  const [pause, setPause] = React.useState(restored?.pause ?? projectMissing)
  const [portraitApproval, setPortraitApproval] = React.useState<typeof restored>()
  const [referenceOverrides, setReferenceOverrides] = React.useState<DramaReferenceOverrides>(restored?.referenceOverrides ?? (!restored && studioSeed?.references || {}))
  const [outfitReferences, setOutfitReferences] = React.useState<DramaReferenceOverrides>(restored?.outfitReferences ?? {})
  const [directDrafts, setDirectDrafts] = React.useState<NonNullable<typeof restored>['directDrafts']>(restored?.directDrafts)
  const [importingReference, setImportingReference] = React.useState(false)
  const [workspaceDialog, setWorkspaceDialog] = React.useState<HTMLDialogElement | null>(null)
  const sheetRef = React.useCallback((element: HTMLElement | null) => setWorkspaceDialog(element?.closest('dialog') ?? null), [])
  const [submitting, setSubmitting] = React.useState(false)
  const sending = submitting || writingInProgress
  const imageVersion = requestedPrompt && 'mediaKey' in requestedPrompt ? requestedPrompt : undefined
  const statePrompt = requestedPrompt && 'stateLabel' in requestedPrompt ? requestedPrompt : undefined
  const { outfitNotes, outfitPhotoNotes, changeOutfitNote, assetPromptDrafts, changeAssetPrompt, savedPromptDrafts,
    setSavedPromptDrafts, versionDraft, setVersionDraft, selection: selectedSource, setSelection, editBaseId, flushDrafts } = useGenerationTextDrafts(
    session, doc, ids, !projectMissing && !retryOnly && !turnaround && !statePrompt, imageVersion, restored,
    imageVersion ? currentImageOption.value : statePrompt ? existing.value : followProject, existing.value, currentImageOption.value, referenceOverrides, studioSeed)
  const selection = imageVersion && outfitReferences[imageVersion.assetId] && selectedSource === currentImageOption.value
    ? followProject : selectedSource
  const usingImage = imageVersion && selection === currentImageOption.value ? imageVersion : undefined
  const retouch = useImageRetouch(session, doc, imageVersion)
  const versionPrompt = usingImage ?? statePrompt
  const [skillChosen, setSkillChosen] = React.useState(restored?.skillChosen ?? false)
  const [writer, setWriter] = React.useState<DramaExecutionSelection | undefined>(restored?.writer)
  const [writerAvailable, setWriterAvailable] = React.useState(false)
  const [projectDefault, setProjectDefault] = React.useState<string | undefined>(restored?.projectDefault)
  const [overviewSelection, setOverviewSelection] = React.useState<ReturnType<typeof overviewWritingMode>>()
  const [overviewSkillMissing, setOverviewSkillMissing] = React.useState(false)
  const [importing, setImporting] = React.useState(false)
  const [skillUnavailable, setSkillUnavailable] = React.useState(false)
  const [readingIssue, setReadingIssue] = React.useState('')
  const progress = writingInProgress ? preview.progress : ''
  const [submitError, setError] = React.useState('')
  React.useEffect(() => {
    if (!overview || selection !== followProject || review || writingInProgress) return
    let live = true
    setOverviewSelection(undefined)
    const api = getDesktopBridge()?.dramaAssets
    if (!api) { setError(assetText('无法读取项目当前的写词 Skill。')); return }
    void api.listWritingSkills(session.projectId).then(inventory => {
      if (live) {
        setProjectDefault(inventory.projectDefault || '')
        setOverviewSkillMissing(!!inventory.unavailable)
        const mode = overviewWritingMode(inventory, doc.library.assets, initialIds, skillChosen, restored?.writesPrompts)
        setOverviewSelection(mode)
        if (mode === 'existing' && !restored) setSelection(existing.value)
      }
    }).catch(e => { if (live) setError(cleanDramaErrorText(String(e))) })
    return () => { live = false }
  }, [overview, review, restored, selection, setSelection, session.projectId, skillChosen, writingInProgress, doc.library.assets, initialIds])
  const previewError = restored && preview.status === 'failed'
    ? (/\bprofile_mismatch\b/i.test(preview.error) ? assetText('写词助手的项目配置尚未就绪，请稍后重试。') : cleanDramaErrorText(preview.error)) : ''
  const error = submitError || (previewError && assetText('预览未完成，图片任务尚未提交。') + previewError)
  const pending = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => pending.current?.abort(), [])
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const { preferences } = useCanvasAssistantPreferences(session.projectId, canvasId)
  const writingExecution = writer ?? canvasExecutionChoice(preferences)
  const revision = useRevisionController({ projectId: session.projectId, canvasId, preferences, execution: writingExecution, setExecution: setWriter })
  const assets = doc.library.assets
  const byId = new Map(assets.map(a => [a.id, a]))
  const followingProject = selection === followProject
  const template = selection === templateSource
  const savedSource: SavedGenerationPromptSource = selection === existing.value
    ? { kind: 'asset' } : template ? { kind: 'template' } : { kind: 'skill', id: followingProject ? projectDefault : selection }
  const useProjectWriting = !overview || (review ? restored?.writesPrompts : overviewSelection === 'project' || overviewSelection === 'missing')
  const canWriteMissing = !turnaround && !versionPrompt && !template && selection !== existing.value &&
    (!followingProject || projectDefault !== undefined && useProjectWriting === true)
  const editingAssetText = !overview && !turnaround && !versionPrompt && selection === existing.value
  const turnaroundRequest = turnaround && { assetId: turnaround.assetId, sourceMediaKey: turnaround.source.mediaKey, prompt: turnaround.prompt,
    negativePrompt: turnaround.negativePrompt, fromVersion: turnaround.fromVersion }
  const batch = review && restored ? restored : { ids, force, pause, writesPrompts: canWriteMissing, referenceOverrides, outfitReferences }
  const restricted = generationSelectionOnly({ selectionOnly, projectMissing, initialIds, ids: batch.ids })
  const batchReferences = React.useMemo(() => {
    if (retouch.request && usingImage) return { [usingImage.assetId]: retouch.request }
    return Object.fromEntries(Object.entries(batch.referenceOverrides ?? {}).filter(([id]) => batch.ids.includes(id)))
  }, [batch.referenceOverrides, batch.ids, retouch.request, usingImage])
  const batchOutfits = React.useMemo(() => Object.fromEntries(
    Object.entries(batch.outfitReferences ?? {}).filter(([id]) => !statePrompt && !turnaround && batch.ids.includes(id)),
  ), [batch.outfitReferences, batch.ids, statePrompt, turnaround])
  const hasOutfitImage = Object.keys(batchOutfits).length > 0
  const selectedIds = ids.filter(id => byId.has(id))
  const studioAsset = !projectMissing && !turnaround && !retryOnly && !statePrompt && initialIds.length === 1 && selectedIds.length === 1
    ? byId.get(selectedIds[0]) : undefined
  const photoOutfit = !!studioAsset && hasOutfitImage
  const savedSources = React.useMemo(() => studioAsset ? assetPromptSources(doc, studioAsset) : undefined, [doc, studioAsset])
  const hasPendingRun = ids.some(id => {
    const record = doc.generation[id]
    return record?.runId && (record.status === 'running' || record.status === 'recoverable')
  })
  const direction = studioAsset && !usingImage && !editingAssetText && !hasOutfitImage && !hasPendingRun
    ? studioDirection(studioAsset, doc, session.projectId, batchReferences, outfitNotes[studioAsset.id], editBaseId === studioAsset.id) : undefined
  const savedEdits = new Map<string, DramaImageWriting>()
  if (usingImage && !hasPendingRun) savedEdits.set(usingImage.assetId, retouch.request ? verbatimDirection(retouch.text) : imageVersionWriting(usingImage, versionDraft))
  if (!direction?.manual && !turnaround && !versionPrompt && Object.keys(savedPromptDrafts).length) {
    for (const id of batch.ids) {
      const asset = byId.get(id)
      const record = doc.generation[id]
      if (!asset || batchOutfits[id] || record?.runId && (record.status === 'running' || record.status === 'recoverable')) continue
      const writing = activeSavedGenerationPromptWriting(doc, asset, savedSource, savedPromptDrafts)
      if (writing) savedEdits.set(id, writing)
    }
  }
  const activeDrafts: Record<string, string> = {}
  const effectiveOutfitNotes = notesForOutfitPhotos(usingImage ? {} : outfitNotes, batchOutfits, outfitPhotoNotes)
  if (editingAssetText) {
    for (const [id, draft] of Object.entries(assetPromptDrafts)) {
      const asset = byId.get(id)
      const record = doc.generation[id]
      if (!asset || !batch.ids.includes(id)) continue
      if (record?.runId && (record.status === 'running' || record.status === 'recoverable')) continue
      if (!batchOutfits[id]) activeDrafts[id] = draft
    }
  }
  if (studioAsset && direction?.manual) activeDrafts[studioAsset.id] = direction.text
  const reviewReferenceIds = React.useMemo(() => {
    if (!projectMissing) return undefined
    const sources = new Set(assets.filter(isProductionAsset).flatMap(a => a.dependencies.map(link => link.sourceId)))
    return new Set(assets.filter(a => a.category === 'character' && sources.has(a.id)).map(a => a.id))
  }, [assets, projectMissing])
  const retryFailed = retryOnly || (!projectMissing && !selectionOnly && initialIds.length === 1 && batch.ids.length === 1 &&
    batch.ids[0] === initialIds[0] && canRetryDramaAsset(doc.generation[batch.ids[0]]))
  const scope = { projectId: session.projectId, assetIds: batch.ids, regenerateIds: batch.force ? batch.ids : undefined, retryOnly: retryFailed, pauseForLead: batch.pause, writeMissingPrompts: batch.writesPrompts,
    selectionOnly: restricted, missingOnly: restricted || !batch.force && !retryFailed && !turnaround,
    reviewedWriting: review?.writing,
    versionPromptAssetId: versionPrompt?.assetId, turnaround: turnaroundRequest, referenceOverrides: batchReferences, outfitReferences: batchOutfits,
    outfitNotes: effectiveOutfitNotes, assetPromptDrafts: { ...activeDrafts, ...Object.fromEntries(Array.from(savedEdits, ([id, writing]) => [id, writing.prompt])) }, reviewReferenceIds }
  const plan = buildDramaGenerationPlan(assets, doc.generation, { ...scope, editingLookId: direction ? studioAsset?.id : undefined,
    savedBatchAssetIds: savedDramaBatchAssetIds(doc, retryFailed) }, active)
  const requestIds = plan.waves.flat()
  const planned = requestIds.map(id => byId.get(id)!)
  const { notes, skillAssets: targets } = planDramaPromptWriting(planned, batch.ids, doc.generation, batchReferences,
    turnaround || versionPrompt ? undefined : effectiveOutfitNotes, !canWriteMissing, batchOutfits, assets)
  const skillAssets = overview && followingProject && overviewSelection === 'missing' ? targets.filter(assetNeedsWriting) : targets
  const exactSelection = !projectMissing && requestIds.length > 0 && requestIds.length === batch.ids.length && requestIds.every(id => batch.ids.includes(id))
  const canSubmitOutfit = exactSelection && planned.every(asset => {
    const id = asset.id
    return notes[id] !== undefined || (asset.category === 'character' && activeDrafts[id] !== undefined && (batchReferences[id] || asset.dependencies.length > 0))
  })
  const showAssetSubmit = editingAssetText && !projectMissing && !canSubmitOutfit && !hasPendingRun
  const emptySavedEdit = batch.ids.find(id => savedEdits.get(id)?.prompt.trim() === '')
  const needsProjectDefault = canWriteMissing && followingProject && skillAssets.length > 0
  const loadingDefault = !turnaround && !versionPrompt && followingProject && (projectDefault === undefined || overview && overviewSelection === undefined)
  const chosenSkill = template ? templateSource : canWriteMissing && savedSource.kind === 'skill' ? savedSource.id : undefined
  const savedSkillPrompts = new Map<string, DramaImageWriting>()
  if (chosenSkill !== undefined) {
    for (const asset of skillAssets) {
      // A new wardrobe or reference request needs its own instructions. Explicit
      // adoptions above still take precedence over any automatic reuse.
      if ((direction?.manual || direction?.wardrobeIssue) && studioAsset?.id === asset.id) continue
      if (savedEdits.has(asset.id) || notes[asset.id] !== undefined || batchOutfits[asset.id] || (batchReferences[asset.id] && !template)) continue
      const visible = !overview && batch.ids.includes(asset.id)
      const saved = reusableSavedSkillWriting(doc, asset, chosenSkill, visible, template)
      if (saved && saved.promptSkillId === undefined && !template && (includedProps(asset.id, assets).length ||
          asset.dependencies.length && !(visible && studioAsset && saved.profile.mode === 'external'))) continue
      if (saved) savedSkillPrompts.set(asset.id, saved)
    }
  }
  const unwrittenAssets = skillAssets.filter(asset => !savedSkillPrompts.has(asset.id) && !savedEdits.has(asset.id))
  const writesPrompts = canWriteMissing && unwrittenAssets.length > 0
  const missingWritingSkill = overview && followingProject ? overviewSkillMissing : skillUnavailable
  const referenceCounts = turnaround ? [1] : requestIds.map(id => dramaReferenceCount(byId.get(id)!, doc.generation, batchReferences, batchOutfits))
  const hasLeadToReview = requestIds.some(id => (reviewReferenceIds?.has(id) || byId.get(id)?.isLead && !byId.get(id)?.dependencies.some(link => link.sourceId))
    && !doc.generation[id]?.selected)
  const baseImage = studioAsset && (studioAsset.category === 'character' || retouch.request) && !hasPendingRun && requestIds.every(id => id === studioAsset.id)
    ? dramaReferenceInputs(studioAsset, doc.generation, batchReferences)[0]?.image?.url : undefined
  const parameters = useDramaImageParameters(referenceCounts, !!turnaround, restored ? restored.imageMeta : studioSeed?.imageMeta, baseImage, planned, restored?.manualAspect)
  const { model, imageSettings, imagesPerAsset, barProps, mixedModes, aspectPending } = parameters
  if (studioAsset) frameStudioDraft(activeDrafts, studioAsset, studioSeed, parameters.frames.overrides.get(studioAsset.id))
  const modelKey = model?.modelKey || model?.value
  const modelVendor = model?.vendor
  const { directText, directInputs, skillPromptRows, reviewedSkillPrompts, invalidSkillPrompt, visibleSubmissions,
    directRows, inlinePrompts, invalidDirect } = generationPromptRows({ doc, byId, language, activeDrafts, notes, outfitNotes,
      batchOutfits, batchReferences, direction, studioAsset, editingAssetText, directDrafts, chosenSkill, aspects: parameters.frames.overrides,
      savedSkillPrompts, savedEdits, selectedIds, plannedSet: new Set(requestIds), canSubmitOutfit, savedSource, statePrompt: !!statePrompt })
  const canSubmitSaved = exactSelection && !hasPendingRun && requestIds.every(id => savedEdits.has(id) || reviewedSkillPrompts.has(id))
  const missingTemplate = template && studioAsset && !photoOutfit && !direction?.manual && !hasPendingRun &&
    requestIds.includes(studioAsset.id) && !savedEdits.has(studioAsset.id) && !savedSkillPrompts.has(studioAsset.id)
  const useDirection = !!direction && !canSubmitSaved
  const missingInput = missingTemplate || useDirection && (!!direction.wardrobeIssue || direction.reselectBase)
  const canSubmitDirect = !hasPendingRun && exactSelection && (useDirection ? !direction.issue : canSubmitSaved || canSubmitOutfit || showAssetSubmit)
  const outfitIssue = !photoOutfit ? undefined
    : assetIssue(plan.blocked.find(row => row.id === studioAsset.id)?.reason) || (
      hasPendingRun ? assetText('这张角色图还有未完成的任务')
      : !baseImage || !exactSelection ? assetText('请先选择一张可用的角色底图')
      : !barProps.selectedModelOption ? assetText('请选择支持多张参考图的图片模型')
      : parameters.unsupportedReferences ? assetText('当前模型不支持这些参考图，请换用多图模型')
      : comfyWorkflowTakesPrompt(model?.meta) === false ? assetText('当前工作流不接收提示词，请更换图片模型')
      : !canSubmitOutfit ? assetText('请重新选择角色底图和服装图') : undefined)
  const directLabel = photoOutfit ? assetText('直接换装') : studioAsset && force
    ? batchReferences[studioAsset.id] || studioAsset.dependencies.length || direction?.reselectBase ? assetText('按底图修改') : assetText('按文字生成新图')
    : !retryOnly && (studioAsset || canSubmitSaved || canSubmitOutfit || showAssetSubmit)
    ? canSubmitSaved || showAssetSubmit ? assetText('用当前提示词生成图片') : hasOutfitImage ? assetText('直接换装') : assetText('按原文直接生成') : undefined
  const savedSubmission = (id: string) => savedEdits.get(id) ?? visibleSubmissions.get(id)?.writing
  const storedText = statePrompt && (versionDraft ?? statePrompt)
  const specialSource: DramaImageWriting | undefined = turnaround
    ? { prompt: turnaround.prompt, negativePrompt: turnaround.negativePrompt, verbatimPromptFields: true,
        profile: { mode: 'asset', source: turnaround.fromVersion ? '图片版本提示词' : '图片节点 · 人物三视图', fingerprint: '' } }
    : storedText && { prompt: storedText.prompt, negativePrompt: storedText.negativePrompt, ...(versionDraft && { verbatimPromptFields: true as const }),
        ...(statePrompt?.prompt === storedText.prompt && { promptLanguage: statePrompt.promptLanguage }),
        profile: { mode: 'asset', source: '资产状态提示词', fingerprint: '' } }
  const specialPreview = specialSource && inspectDramaSubmission(() => {
    const selected = resolveDramaImageWriting(specialSource, language)
    const target = statePrompt && byId.get(statePrompt.assetId)
    return target && !versionDraft ? withGenerationDesign(doc, target, selected) : selected
  })
  const reviewedTexts = new Map(Array.from(review?.writing ?? [], ([id, draft]) => {
    const record = review?.document.generation[id]
    const frozen = record?.status === 'running' && !!record.runId
    return [id, inspectDramaSubmission(() => frozen ? draft : reviewImageWriting(byId.get(id), assets, resolveDramaImageWriting(draft, language)))]
  }))
  const invalidReview = [...reviewedTexts].find(([, value]) => value.issue)
  React.useEffect(() => {
    setError('')
    const failed = previews.snapshot()
    if (failed.status !== 'failed' || failed.context !== restored) return
    const source = failed.context
    if (ids !== source.ids || selectedSource !== source.selection || skillChosen !== !!source.skillChosen || pause !== source.pause || referenceOverrides !== source.referenceOverrides || outfitNotes !== source.outfitNotes || (source.outfitPhotoNotes && outfitPhotoNotes !== source.outfitPhotoNotes) || assetPromptDrafts !== source.assetPromptDrafts || outfitReferences !== source.outfitReferences || versionDraft !== source.versionDraft || directDrafts !== source.directDrafts || (source.savedPromptDrafts ?? noSavedPromptDrafts) !== savedPromptDrafts ||
        (writer && writer !== source.writer) || (modelKey && (modelKey !== source.target.modelKey || modelVendor !== source.target.vendor))) {
      previews.clear()
    }
  }, [previews, ids, selectedSource, outfitPhotoNotes, skillChosen, pause, writer, modelKey, modelVendor, restored, referenceOverrides, outfitReferences, outfitNotes, assetPromptDrafts, versionDraft, directDrafts, savedPromptDrafts])
  const character = turnaround ? byId.get(turnaround.assetId) : undefined
  const before = turnaround ? doc.generation[turnaround.assetId] : undefined
  const hasOfficialSheet = isFinalDramaTurnaround(before)
  const editedIds = review && preview.status === 'ready'
    ? [...review.writing.keys()].filter(id => preview.originals.get(id) !== review.writing.get(id)) : []
  const emptyPromptId = [...reviewedTexts].find(([, value]) => value.writing && !value.writing.prompt.trim())?.[0]
  const scopeGroups = React.useMemo(() => {
    if (!projectMissing) return []
    if (review?.projectPlan) {
      const snapshot = review.projectPlan
      const included = [...snapshot.waves.flat(), ...snapshot.pausedIds, ...snapshot.blocked.map(item => item.id)]
      return groupProjectGenerationScope(review.document, buildCharacterGroups(review.document, []), included, review.referenceOverrides ?? {}, review.outfitReferences ?? {})
    }
    return groupProjectGenerationScope(doc, characterGroups, initialIds, batchReferences, batchOutfits)
  }, [projectMissing, review, doc, characterGroups, initialIds, batchReferences, batchOutfits])
  const unlinkedLooks = review?.projectPlan ? scopeGroups.flatMap(group => group.rows.filter(row => row.checkPortrait && review.writing.has(row.asset.id))) : []
  const needsPortraitApproval = unlinkedLooks.length > 0 && portraitApproval !== restored

  const start = async (direct = false) => {
    flushDrafts()
    const target = review?.target ?? (model && { modelKey: model.modelKey || model.value, vendor: model.vendor, label: model.label, parameters: imageSettings })
    if (pending.current || sending || revision.blocked || !target || (!review && (aspectPending || missingInput))) return
    setError('')
    if (emptyPromptId || invalidReview || (!review && (emptySavedEdit || invalidSkillPrompt)) || specialPreview?.issue || needsPortraitApproval) return
    if (direct && (!canSubmitDirect || review || outfitIssue)) return
    if ((direct || overview) && comfyWorkflowTakesPrompt(model?.meta) === false) {
      setError(assetText('这个工作流不接收提示词，请选择支持提示词的图片模型。'))
      return
    }
    const finishWriting = (writing: Map<string, DramaImageWriting>) => {
      for (const asset of planned) {
        const saved = savedSubmission(asset.id)
        if (saved) {
          writing.set(asset.id, saved)
          continue
        }
        const record = doc.generation[asset.id]
        const replay = record?.status === 'running' && !!record.runId
        const stored = writing.get(asset.id)
        const resolved = inspectDramaSubmission(() => replay ? record!.runWriting ?? rawDirectDramaImageWriting(asset, undefined, undefined, assets)
          : stored ? withGenerationDesign(doc, asset, resolveDramaImageWriting(stored, language)) : directText(asset, false))
        if (!resolved.writing) throw new Error('「' + asset.name + '」' + resolved.issue)
        const text = !replay && stored ? framedWriting(resolved.writing, asset, parameters.frames.overrides.get(asset.id)) : resolved.writing
        if (!text.prompt.trim()) throw new Error(assetText('缺少图片提示词：') + asset.name)
        const negative = replay ? record.runSettings?.imageSettings?.negative_prompt : undefined
        writing.set(asset.id, typeof negative === 'string' ? applyDramaNegativePrompt(text, negative) : text)
      }
      const resume = planned.some(asset => doc.generation[asset.id]?.status === 'running' && doc.generation[asset.id]?.runId)
      return { document: doc, target, writing, writer: writesPrompts ? dramaExecutionLabel(writingExecution) : '', referenceOverrides: batchReferences, outfitReferences: batchOutfits,
        aspectByAsset: parameters.frames.byAsset, aspectMessage: parameters.frames.message,
        ...(projectMissing && { projectPlan: plan, imagesPerAsset: resume ? undefined : imagesPerAsset }) }
    }
    if (!turnaround && !review && !direct) {
      previews.start({ initialIds, ids, force, retryOnly, projectMissing, selectionOnly, overview, pause, writesPrompts, selection: selectedSource, skillChosen, writer: writingExecution, projectDefault, target, imageMeta: barProps.meta, manualAspect: parameters.manualAspect, versionPrompt: requestedPrompt, versionDraft, imagePromptLanguage: language, referenceOverrides, outfitReferences, outfitNotes, outfitPhotoNotes, assetPromptDrafts, directDrafts, savedPromptDrafts }, async (signal, onStatus) => {
        let skillId = selection
        if (needsProjectDefault) {
          const api = getDesktopBridge()?.dramaAssets
          if (!api) throw new Error(assetText('无法读取项目当前的写词 Skill。'))
          skillId = await api.getWritingDefault(session.projectId) || ''
          signal.throwIfAborted()
          if (skillId !== projectDefault) {
            setProjectDefault(skillId)
            throw new Error(assetText('项目写词 Skill 已变化，请核对后重新预览。'))
          }
        }
        if (!requestIds.length) throw new Error(assetText('当前范围没有可生成的资产。'))
        if (comfyWorkflowTakesPrompt(model?.meta) === false) throw new Error(assetText('这个工作流不接收提示词，请选择可使用提示词的图片模型。'))
        const writing = new Map<string, DramaImageWriting>()
        if (statePrompt && specialSource) writing.set(statePrompt.assetId, specialSource)
        if (writesPrompts) {
          const prepared = await prepareDramaImageWriting({
            assets: unwrittenAssets, projectId: session.projectId, canvasId, preferences, doc, referenceOverrides: batchReferences, outfitReferences: batchOutfits,
            outfitNotes: { ...effectiveOutfitNotes, ...notes },
            promptSkillId: skillId, writingExecution, imageTarget: { ...target,
              parameters: Object.fromEntries(Object.entries(target.parameters).filter(([, value]) =>
                value !== '' && value != null)) },
            signal, onStatus,
            savePrompt: (id, writing) => session.update(current => {
              signal.throwIfAborted()
              if (!current || !current.library.assets.some(asset => asset.id === id && !asset.archived)) throw new Error(assetText('资产已移除，请重新选择。'))
              return storeDramaSkillPrompt(current, id, writing)
            }),
          })
          for (const asset of unwrittenAssets) {
            const text = prepared.get(asset.id)
            if (!text?.prompt.trim()) throw new Error(assetText('缺少该资产的写词结果：') + asset.name)
            writing.set(asset.id, text)
          }
        }
        signal.throwIfAborted()
        return finishWriting(writing)
      })
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setSubmitting(true)
    let assetNames = ''
    try {
      const current = session.snapshot().document
      if (!current) throw new Error(assetText('资产库已关闭。'))
      if ((current.imagePromptLanguage ?? 'en') !== language) {
        throw new Error(assetText('项目生图语言已更改，请按当前设置重新核对提示词。'))
      }
      const currentPlan = buildDramaGenerationPlan(current.library.assets, current.generation,
        { ...scope, savedBatchAssetIds: savedDramaBatchAssetIds(current, retryFailed) }, activeDramaGenerationAssets(session.projectId))
      const submittingIds = currentPlan.waves.flat()
      if (!submittingIds.length) throw new Error(assetIssue(currentPlan.blocked[0]?.reason) || assetText('当前范围没有可生成的资产。'))
      const submission = turnaround && specialPreview?.writing ? {
        document: doc, target, writer: '', writing: new Map([[turnaround.assetId, specialPreview.writing]]),
      } : direct ? {
        document: doc, target, writer: '', referenceOverrides: batchReferences, outfitReferences: batchOutfits,
        writing: new Map(planned.map(asset => [asset.id, savedSubmission(asset.id) ?? directText(asset, true)])),
      } : review && { ...review, writing: new Map(Array.from(reviewedTexts, ([id, item]) => {
        if (!item.writing) throw new Error(item.issue)
        return [id, item.writing]
      })) }
      if (submission && ((review?.projectPlan && JSON.stringify(currentPlan) !== JSON.stringify(review.projectPlan)) ||
          (restricted && submittingIds.length !== submission.writing.size) ||
          (!review && submittingIds.length !== requestIds.length) || editedIds.some(id => !submittingIds.includes(id)) ||
          !canSubmitDramaGenerationReview(submission, current, submittingIds))) {
        if (review && !editedIds.length && previews.snapshot().context === restored) previews.clear()
        throw new Error(review ? assetText('本批资产或参考图在预览期间已更新，请重新预览。') : assetText('本次资产或参考图已变化，请核对后再生成。'))
      }
      const name = current.library.assets.find(asset => asset.id === submittingIds[0])!.name
      assetNames = submittingIds.length === 1 ? assetText('「{0}」', name) : assetText('「{0}」等 {1} 项', name, submittingIds.length)
      const summary = await runPersistentDramaBatch(session, {
        assets: current.library.assets,
        ...scope,
        imagePromptLanguage: language,
        modelKey: target.modelKey,
        vendor: target.vendor,
        // Each reviewed asset already carries the effective text, including any last-minute edits.
        imageSettings: target.parameters,
        aspectByAsset: review ? review.aspectByAsset : parameters.frames.byAsset,
        readRecords: session.records,
        onUpdate: session.record,
        bindImage: bindDramaImage,
        reviewedWriting: submission?.writing,
        onReady: () => {
          controller.signal.throwIfAborted()
          pending.current = null
          if (submission && restored && previews.snapshot().context === restored) previews.clear()
          started(assetNames)
        },
      }, review && !turnaround ? previews.checkpointId() : undefined)
      const records = session.records()
      const awaitingChoice = summary.completed.filter(id => !records[id]?.selected).length
      const failed = summary.failed.filter(id => records[id]?.status !== 'recoverable')
      const recoverable = [...summary.failed, ...summary.partial].filter(id => records[id]?.status === 'recoverable')
      const issueId = summary.failed[0] || summary.partial[0]
      const reason = recoverable.length ? assetText('进度已保存，点「继续本批出图」可先找回原任务结果。')
        : submittingIds.length === 1 && issueId ? dramaGenerationErrorText(records[issueId]) : ''
      if (turnaround && summary.completed.includes(turnaround.assetId)) {
        const updated = session.records()[turnaround.assetId]
        const selected = updated?.selected?.mediaKey
        notify(assetNames + (selected && selected !== before?.selected?.mediaKey && updated.turnaroundSources?.[selected] === turnaround.source.mediaKey
          ? assetText('三视图已生成，并已用作角色正式资产。')
          : assetText('三视图已生成，在角色详情中点「用作正式资产」即可选用。')))
        return
      }
      notify(
        assetNames + assetText(' · 本批已出图 ') +
          summary.completed.length +
          assetText(' 项') + (awaitingChoice ? '（' + awaitingChoice + assetText(' 项待选定稿）') : '') +
          (summary.partial.length ? '，' + summary.partial.length + assetText(' 项已部分出图') : '') +
          (recoverable.length ? '，' + recoverable.length + assetText(' 项待找回') : '') +
          (failed.length ? assetText('，失败 ') + failed.length + assetText(' 项') : '') +
          (summary.stoppedIds?.length ? assetText('，已停止 ') + summary.stoppedIds.length + assetText(' 项未开始资产') : '') +
          (summary.blocked.length ? assetText('，受阻 ') + summary.blocked.length + assetText(' 项') : '') +
          (summary.pausedIds.length ? assetText('。选定参考资产的定稿图后可继续。') : '。') + reason,
      )
    } catch (e) {
      if (!controller.signal.aborted) {
        const message = cleanDramaErrorText(e instanceof Error ? e.message : String(e))
        if (pending.current) {
          setError(message)
        } else notify(assetNames + message)
      }
    } finally {
      pending.current = null
      setSubmitting(false)
    }
  }
  const [selectedPreview, setSelectedPreview] = React.useState('')
  const previewId = review?.writing.has(selectedPreview) ? selectedPreview
    : studioAsset && review?.writing.has(studioAsset.id) ? studioAsset.id : review?.writing.keys().next().value
  const order = studioAsset && <StudioOrder asset={studioAsset} byId={byId} plan={plan} imagesPerAsset={imagesPerAsset} mixedModes={mixedModes} />
  const writingPreview = review && <DramaWritingPreview selection={studioAsset && previewId ? { id: previewId, select: setSelectedPreview } : undefined} onEdit={previews.editWriting} disabled={sending} referencesAfterPrompt={inlineReview}
        renderReference={id => <BatchReferenceSummary hasGallery={!!studioAsset} doc={review.document} assetIds={[id]} overrides={review.referenceOverrides} outfitReferences={review.outfitReferences} />}
        items={Array.from(review.writing, ([id, text]) => {
          const original = preview.status === 'ready' ? preview.originals.get(id) : undefined
          const record = review.document.generation[id]
          return { id, name: byId.get(id)?.name ?? id, prompt: text.prompt, negativePrompt: text.negativePrompt,
            source: (original ?? text).profile.source, submission: reviewedTexts.get(id), modified: !!original && original !== text, locked: record?.status === 'running' && !!record.runId }
        })} />
  const reviewTitle = projectMissing && overview ? assetText('核对生成清单') : assetText('确认生图提示词')
  // Keep single-asset revisions when returning to settings or selecting another
  // Skill. Only attach a draft to the same underlying prompt that was reviewed.
  const edited = studioAsset && editedIds.length === 1 && editedIds[0] === studioAsset.id && !review?.stale
    ? review?.writing.get(studioAsset.id) : undefined
  const original = edited && studioAsset && preview.status === 'ready' ? preview.originals.get(studioAsset.id) : undefined
  const savedRow = original && studioAsset && !versionPrompt && !direction?.manual && !hasOutfitImage
    ? readSavedGenerationPrompt(doc, studioAsset, savedSource, original.promptLanguage ?? language) : undefined
  const savedBody = studioAsset && original && savedRow?.hasSaved && imagePromptBody(framedWriting(
    { ...original, prompt: savedRow.prompt, negativePrompt: savedRow.negativePrompt }, studioAsset, parameters.frames.overrides.get(studioAsset.id), chosenSkill))
  const keepEdit = edited && original && studioAsset && (usingImage || savedBody === imagePromptBody(original))
  const returnToSettings = () => {
    if (keepEdit && edited) {
      const prompt = imagePromptBody(edited)
      if (usingImage) setVersionDraft({ prompt })
      else if (savedRow && editingAssetText && !savedRow.bilingual) changeAssetPrompt(savedRow.assetId, prompt)
      else if (savedRow) setSavedPromptDrafts(old => updateSavedGenerationPromptDraft(old, savedRow, { prompt }))
    }
    previews.clear()
    setSelectedPreview('')
    setError('')
  }
  const reviewFooter = review && <footer className="drama-batch-footer">
    {order}
    {error && <p role="alert">{error}</p>}
    {emptyPromptId && <p role="status">{assetText('请填写「')}{byId.get(emptyPromptId)?.name ?? emptyPromptId}{assetText('」的成品提示词。')}</p>}
    {invalidReview && <p role="alert">{assetText('请核对「')}{byId.get(invalidReview[0])?.name}{assetText('」的提示词。')}{invalidReview[1].issue}</p>}
    {!error && !requestIds.length && <p role="status">{assetIssue(plan.blocked[0]?.reason) || assetText('当前范围没有可生成的资产。')}</p>}
    {!studioAsset && <button type="button" onClick={close}>{assetText('关闭')}</button>}
    <button disabled={sending} onClick={returnToSettings}>{editedIds.length && !keepEdit ? assetText('放弃修改并返回') : assetText('返回调整')}</button>
    {review.stale && <p role="alert">{assetText('参考图或资产已变化，请返回调整后再生成。')}</p>}
    <button className="primary" disabled={sending || revision.blocked || review.stale || !requestIds.length || !!emptyPromptId || !!invalidReview || needsPortraitApproval} onClick={() => void start()}>{assetText('确认生成 {0} 项', review.projectPlan ? review.writing.size : requestIds.length)}</button>
  </footer>
  if (review && !inlineReview) {
    return <PromptRevisionContext.Provider value={revision.value}>
    <section className="drama-sheet drama-batch-sheet is-review" aria-label={reviewTitle} onBlurCapture={previews.flushEdits}>
      <header><h2>{reviewTitle}</h2></header>
      <div className="drama-batch-body">
      <p>{assetText('图片模型 ·')} {review.target.label}{review.writer && <><br />{assetText('所选写词模型 ·')} {review.writer}</>}</p>
      {review.aspectMessage && <small>{review.aspectMessage}</small>}
      {review.projectPlan && <>
        <h3>{assetText('本次生成')} {review.writing.size} {assetText('项')}{review.imagesPerAsset ? assetText(' · 每项 {0} 张 · 预计 {1} 张', review.imagesPerAsset, review.writing.size * review.imagesPerAsset) : ''}</h3>
        <ProjectGenerationScope groups={scopeGroups} plan={review.projectPlan} selected={batch.ids} />
      </>}
      {writingPreview}
      {!!unlinkedLooks.length && <label className="drama-check drama-batch-pause">
        <input type="checkbox" checked={!needsPortraitApproval} disabled={sending} onChange={event => setPortraitApproval(event.target.checked ? restored : undefined)} />
        {assetText('确认按当前参考设置生成这')} {unlinkedLooks.length} {assetText('套未指定同角色底图的造型')}
      </label>}
      {!!unlinkedLooks.length && <small>{assetText('需要沿用同一张脸时，返回调整，在角色原型设置中选择底图。')}</small>}
      </div>
      {reviewFooter}
    </section></PromptRevisionContext.Provider>
  }
  const firstName = byId.get(selectedIds[0])?.name
  const assetTitle = selectedIds.length > 1 && firstName ? assetText('{0} 等 {1} 项资产', firstName, selectedIds.length) : firstName || assetText('选择资产')
  const blockedList = <GenerationIssues byId={byId} plan={plan} overview={overview} />
  // The character reference already has a full prompt editor beside it.
  const portraitPrompt = studioAsset?.category === 'character' && editingAssetText && !hasOutfitImage &&
    (batchReferences[studioAsset.id] || studioAsset.dependencies.length) ? inlinePrompts[0] : undefined
  const updatePortraitPrompt = (id: string, value?: string) => {
    changeAssetPrompt(id, value)
    if (portraitPrompt?.id !== id || !directDrafts?.[id]) return
    const next = { ...directDrafts }
    if (value === undefined || next[id].source !== portraitPrompt.sourceKey) delete next[id]
    else next[id] = { source: directInputs(byId.get(id)!, true, value).source, text: { prompt: value } }
    setDirectDrafts(next)
  }
  const references: BatchReferenceProps = {
    currentVersion: imageVersion?.mediaKey,
    outfitAdvisor: { projectId: session.projectId, canvasId, preferences, execution: writingExecution },
    projectId: session.projectId, doc: review?.document ?? doc, assetIds: ids, overrides: review?.referenceOverrides ?? batchReferences,
    outfitReferences: review?.outfitReferences ?? outfitReferences, disabled: sending || inlineReview,
    onImportingChange: setImportingReference, outfitNotes: effectiveOutfitNotes, allowOutfitNotes: !statePrompt && !retouch.request,
    assetPromptDrafts: editingAssetText ? assetPromptDrafts : undefined, onAssetPromptChange: portraitPrompt ? updatePortraitPrompt : changeAssetPrompt,
    savedPromptEditIds: Array.from(savedEdits.keys()), directionHint: direction && canSubmitSaved
      ? assetText('填写后，本次改用这里的要求') : direction?.hint,
    onOutfitReferenceChange: (id, image, portrait) => {
      if (portrait || !image) setReferenceOverrides(old => {
        if (portrait && !old[id]) return { ...old, [id]: { ...portrait, outfitOnly: true } }
        if (image || !old[id]?.outfitOnly) return old
        const next = { ...old }
        delete next[id]
        return next
      })
      setOutfitReferences(old => {
        const next = { ...old }
        if (image) next[id] = image
        else delete next[id]
        return next
      })
    },
    onOutfitNoteChange: (id, value) => changeOutfitNote(id, value, batchOutfits[id]?.image.mediaKey),
    onChange: (id, value) => {
      retouch.end()
      if (imageVersion && !skillChosen) {
        if (!value && !hasOutfitImage) setSelection(currentImageOption.value)
        else if (value && !referenceOverrides[id] && !versionDraft) setSelection(followProject)
      }
      setReferenceOverrides(old => {
        const next = { ...old }
        if (value) next[id] = value
        else delete next[id]
        return next
      })
    },
  }
  // A restored legacy batch draft already has an inline editor. Show each asset in only one place.
  const editableSkillRows = skillPromptRows.filter(row => !overview && (row.modified ||
    !selectedIds.includes(row.id) && (row.submission.issue || !row.submission.writing?.prompt.trim())))
  const inlineIds = new Set([...editableSkillRows, ...inlinePrompts].map(row => row.id))
  const savedPrompts = !photoOutfit && !overview && !turnaround && !versionPrompt && <SavedGenerationPrompts compact={!!studioAsset && !editingAssetText} usingDirection={direction?.manual}
          assets={selectedIds.filter(id => !inlineIds.has(id)).map(id => byId.get(id)!)} doc={doc}
          source={savedSource} drafts={savedPromptDrafts} submissions={visibleSubmissions} onDraftsChange={setSavedPromptDrafts} disabled={sending} />
  const promptFields = <GenerationPromptFields {...{ editableSkillRows, inlinePrompts, portraitPrompt, sending, readingIssue, setReadingIssue,
    directDrafts, setDirectDrafts, changeAssetPrompt, editingAssetText, batchOutfits }} />
  const pauseControl = !photoOutfit && hasLeadToReview && <label className="drama-check drama-batch-pause">
        <input type="checkbox" disabled={sending} checked={pause} onChange={e => setPause(e.target.checked)} />
        <span>{projectMissing ? assetText('人物底图先选定稿，再生成依赖它的素材') : assetText('主角原型出图后，由我选定稿')}</span>
      </label>
  const outfitInfo = canSubmitSaved ? null : canSubmitOutfit ? <small role="status">{hasOutfitImage
        ? assetText('点「直接换装」会把角色原型图和服装参考图交给图片模型，跳过写词和预览。')
        : assetText('按原文直接生成会把本次填写的文字发给图片模型。')}</small> : !hasOutfitImage && Object.keys(notes).length > 0 && <small role="status">{!canWriteMissing
        ? assetText('本次换装直接使用原型图和服装要求。如需扩写，请选择具体的写词 Skill。')
        : assetText('本次换装将使用所选写词模型。如需直接换装，请选择「沿用当前提示词」。')}</small>
  const skillPicker = <PromptSkillPicker studio={!!studioAsset} projectId={session.projectId} value={selection} onChange={id => {
        if (inlineReview) returnToSettings()
        setSelection(id)
        setSkillChosen(true)
      }}
        inlineCards label={assetText('本批生图写词 Skill')} projectDefault={projectDefault} savedSources={savedSources} onInventoryDefault={setProjectDefault}
        imagePromptOption={imageVersion && !photoOutfit ? currentImageOption : undefined} existingPromptOption={existing}
        disabled={sending || (inlineReview && !!editedIds.length && !keepEdit)} onImportingChange={setImporting} onSelectionUnavailable={setSkillUnavailable} />
  const writerPicker = writesPrompts && !inlineReview && <div className="drama-batch-writer">
        <DramaExecutionPicker studio={!!studioAsset} inlineModels purpose="写词" projectId={session.projectId} preferences={preferences}
          value={writingExecution} onChange={setWriter}
          disabled={sending} onAvailabilityChange={setWriterAvailable} />
      </div>
  const imagePanel = <GenerationImageSettings parameters={parameters} studio={!!studioAsset} disabled={sending || inlineReview}
    workspaceDialog={workspaceDialog} hasReferences={referenceCounts.some(Boolean)} hasOutfitImage={hasOutfitImage} turnaround={!!turnaround} />
  const controlsDisabled = sending || revision.blocked || importing || importingReference || aspectPending || missingInput || !!emptySavedEdit || !!invalidSkillPrompt || !model
  const previewDisabled = !!specialPreview?.issue || (writesPrompts && (!writerAvailable || missingWritingSkill)) || loadingDefault
  const outfitPreview = photoOutfit && <GenerationActions studio overview={false} turnaround={false}
    count={requestIds.length} writing={writesPrompts} retryWriting={!!previewError && writesPrompts}
    disabled={controlsDisabled || !!outfitIssue} previewDisabled={previewDisabled} directDisabled start={start} />
  const displayedAsset = studioAsset && inlineReview && previewId ? references.doc.library.assets.find(a => a.id === previewId) ?? studioAsset : studioAsset
  const linkedCount = requestIds.filter(id => id !== studioAsset?.id).length
  return (
    <PromptRevisionContext.Provider value={revision.value}>
    <section className={'drama-sheet drama-batch-sheet' + (studioAsset ? ' is-studio' : '') + (inlineReview ? ' is-review is-inline-review' : turnaround ? ' is-turnaround' : overview ? ' is-overview' : '')}
      aria-label={inlineReview ? reviewTitle : turnaround ? assetText('生成角色三视图') : assetText('批量出图计划')} ref={sheetRef} onBlurCapture={inlineReview ? previews.flushEdits : undefined}>
      {studioAsset && displayedAsset ? <>
        <StudioHeader asset={studioAsset} close={close} />
        <StudioBody asset={displayedAsset} references={references} linkedCount={linkedCount} reviewModel={review?.target.label}
          imageEditor={imageVersion && !inlineReview && !photoOutfit && <StudioImagePrompt version={imageVersion} active={!!usingImage}
            record={doc.generation[imageVersion.assetId]} hasBase={!!batchReferences[imageVersion.assetId] || !!studioAsset.dependencies.length || !!direction?.reselectBase}
            draft={versionDraft} onEdit={setVersionDraft} disabled={sending || importingReference}
            retouch={!referenceOverrides[imageVersion.assetId] && !hasOutfitImage ? retouch : undefined}
            onSwitch={() => { setSelection(usingImage ? followProject : currentImageOption.value); setSkillChosen(false) }} />}
          writing={!retouch.request && <>{skillPicker}{writerPicker}</>} settings={imagePanel} outfitPreview={outfitPreview}
          prompts={inlineReview ? writingPreview : <>{savedPrompts}{promptFields}</>}
          warnings={!inlineReview && !photoOutfit && <>{selectionOnly && <small>{assetText('仅补所选缺图')}</small>}{pauseControl}{blockedList}</>} />
      </> : <>
      <header>
        <h2><IconPhoto size={22} aria-hidden="true" /><span>{projectMissing && !restricted ? assetText('生成全剧缺失素材') : turnaround ? assetText('生成角色三视图') : assetTitle}</span>
          {restricted && <small>{assetText('仅补所选缺图')}</small>}</h2>
      </header>
      <div className="drama-batch-body">
      <div className="drama-batch-columns">
      <div className="drama-batch-plan">
      {inlineReview ? <>
        <h3 className="drama-batch-section-title"><IconStack2 size={18} />{assetText('本次资产')}</h3>
        {selectedIds.length === 1 && <ul className="drama-batch-other-assets">
          <li><BatchAssetThumb asset={byId.get(selectedIds[0])!} doc={doc} /><span>{firstName}</span></li>
        </ul>}
        <div className="drama-batch-inline-writing">{writingPreview}</div>
      </> : <>
      {turnaround ? <p className="drama-turnaround-note">{hasOfficialSheet
        ? assetText('新三视图会加入候选，可在角色详情中更换正式资产。')
        : assetText('首次生成单张三视图会自动用作正式资产。生成多张时，可在角色详情中选用。')}</p> : <>
      <GenerationTargets {...{ doc, byId, overview, projectMissing, sending, scopeGroups, plan, planned, initialIds, ids, setIds }} />
      {savedPrompts}
      {!overview && ids.some(id => byId.get(id)?.category === 'character') && <BatchAssetReferences {...references} />}
      {!overview && ids.some(id => byId.get(id)?.category !== 'character') && <ul className="drama-batch-other-assets">
        {ids.map(id => {
          const asset = byId.get(id)
          return asset && asset.category !== 'character' && <li key={id}><BatchAssetThumb asset={asset} doc={doc} /><span><small>{asset.category === 'scene' ? assetText('场景') : assetText('道具')}</small>{asset.name}</span></li>
        })}
      </ul>}
      {!turnaround && statePrompt && <div className="drama-batch-inline-writing">
        <DramaWritingPreview title={assetText('本次使用的资产状态提示词')} items={[{ id: statePrompt.assetId,
          name: [byId.get(statePrompt.assetId)?.name, statePrompt.stateLabel].filter(Boolean).join(' · '),
          prompt: specialSource!.prompt, negativePrompt: specialSource!.negativePrompt,
          source: specialSource!.profile.source, submission: specialPreview, modified: !!versionDraft }]}
          disabled={sending} onEdit={(_, change) => setVersionDraft(change ? { ...(versionDraft ?? statePrompt), ...change } : undefined)} />
      </div>}
      {promptFields}
      {pauseControl}
      <GenerationWaves doc={doc} byId={byId} plan={plan} overview={overview} />
      </>}
      {blockedList}
      {!!plan.pausedIds.length && <p>{plan.pausedIds.length} {assetText('项留待挑选底图后制作。')}</p>}
      {overview && plan.blocked.some(item => item.reason === '缺少图片提示词') && <p>{assetText('有些资产还没有提示词。可在「本批提示词来源」选择「按项目写词设置生成提示词」，也可先在资产卡手动填写。')}</p>}
      {!requestIds.length && !turnaround && <p>{!ids.length && initialIds.length > 0
        ? assetText('请先勾选要生成的资产。') : assetText('当前范围没有可提交的缺失项。')}</p>}
      </>}
      </div>
      <div className="drama-batch-settings">
      {!turnaround && !overview && <h3 className="drama-batch-section-title"><IconAdjustmentsHorizontal size={18} />{assetText('生成设置')}</h3>}
      {outfitInfo}
      {overview ? <label>{assetText('本批提示词来源')}
        <select value={followingProject && overviewSelection === 'existing' ? existing.value : selection} disabled={sending}
          onChange={event => { setSelection(event.target.value); setSkillChosen(true) }}>
          <option value={existing.value}>{assetText('直接使用资产卡现有提示词')}</option>
          <option value={followProject}>{assetText('按项目写词设置生成提示词')}</option>
          {!followingProject && selection !== existing.value && <option value={selection}>{assetText('使用本批选定的写词 Skill')}</option>}
        </select>
      </label> : turnaround ? <>
        <div className="drama-turnaround-source">
          <DramaPreviewImage src={turnaround.source.url} label={(character?.name ?? '') + assetText(' · 定稿底图')} assetId={turnaround.assetId} sourceName={character?.name}>
            <img src={turnaround.source.url} alt={assetText('本次生成使用的定稿底图')} />
          </DramaPreviewImage>
          <div><strong>{character?.name}</strong><small>{assetText('定稿底图 · 本次生成参考')}</small></div>
        </div>
        <details open className="drama-turnaround-prompt"><summary>{assetText('三视图提示词')}</summary>
        <DramaWritingPreview title={assetText('本次生图提示词')} promptLabel={assetText('三视图提示词')} items={[{ id: turnaround.assetId, name: character?.name ?? '',
          prompt: turnaround.prompt, negativePrompt: turnaround.negativePrompt, source: specialSource!.profile.source, submission: specialPreview }]}
          disabled={sending} onEdit={(_, change) => { if (change) onTurnaroundChange({ ...turnaround, ...change }) }} />
        </details>
      </> : versionPrompt ? null : skillPicker}
      {imagePanel}
      {overview && <small>{loadingDefault ? assetText('正在读取项目写词设置…') : writesPrompts && missingWritingSkill
        ? assetText('项目写词 Skill 不可用。可直接使用资产卡现有提示词，或在「更多设置」中更换 Skill。')
        : writesPrompts ? assetText('按所选 Skill 写词后核对生成清单。') : assetText('使用资产已有提示词。下一步核对角色、造型和出图数量。')}</small>}

      </div>
      {writerPicker}
      </div>
      </div>
      </>}
      {inlineReview ? reviewFooter : <footer className="drama-batch-footer">
      {order}
      {studioAsset && !progress && !error && useDirection && !direction.suggestion && !direction.wardrobeIssue && direction.issue &&
        <small className="studio-hint" role="status">{direction.issue}</small>}
      {progress && <small role="status">{progress} {assetText('关闭后会在后台继续。')}</small>}
      {!studioAsset && !progress && !turnaround && !overview && !error && <small>{writesPrompts && !writerAvailable && !canSubmitOutfit
        ? assetText('请在「写词模型」中查看可用状态或更换模型。')
        : assetText('本次计划生成 ') + requestIds.length + assetText(' 项') + (writesPrompts ? assetText('，预览时需为 ') + unwrittenAssets.length + assetText(' 项写词') : canSubmitSaved ? assetText('，沿用当前提示词') : '')}</small>}
      {projectMissing && <button type="button" className="drama-batch-options" disabled={sending || importing || importingReference}
        onClick={() => { if (preview.status === 'failed') previews.clear(); setError(''); setShowSettings(overview) }}>
        {overview ? assetText('更多设置') : assetText('返回批量概览')}
      </button>}
      {error && <p role="alert">{error}</p>}
      {!error && !progress && outfitIssue && <p className="studio-outfit-issue" role="status">{outfitIssue}</p>}
      {missingTemplate && <p role="alert">{assetText('这版模板还不能直接使用。请核对正文和服装要求，或切换写词方式。')}</p>}
      {emptySavedEdit && !retouch.request && <p role="alert">{usingImage ? assetText('请填写提示词，或恢复原文。') : assetText('请填写「') + byId.get(emptySavedEdit)?.name + assetText('」本次使用的提示词。')}</p>}
      {invalidSkillPrompt && (editableSkillRows.includes(invalidSkillPrompt) ? <button type="button" className="studio-prompt-fix"
        onClick={e => {
          setReadingIssue(invalidSkillPrompt.id)
          const sheet = e.currentTarget.closest('.drama-batch-sheet')
          e.currentTarget.ownerDocument.defaultView?.requestAnimationFrame(() => {
            const field = sheet?.querySelector<HTMLTextAreaElement>('.drama-batch-inline-writing .drama-writing-field > textarea')
            field?.scrollIntoView({ block: 'center' })
            field?.focus({ preventScroll: true })
          })
        }}>{assetText('核对「')}{invalidSkillPrompt.name}{assetText('」提示词')}</button> :
        <p role="alert">「{invalidSkillPrompt.name}」{invalidSkillPrompt.submission.issue || assetText('请填写提示词。')}</p>)}
      {invalidDirect && directRows.length > 1 && <p role="alert">{assetText('请核对「')}{invalidDirect.name}{assetText('」的本次生图提示词。')}</p>}
      {writingInProgress && <button type="button" onClick={previews.cancel}>{assetText('取消写词')}</button>}
      {!turnaround && preview.status === 'failed' && <button type="button" onClick={previews.clear}>{assetText('放弃预览')}</button>}
      {!studioAsset && <button type="button" onClick={close}>{turnaround ? assetText('返回角色详情') : assetText('关闭')}</button>}
      <GenerationActions studio={!!studioAsset} overview={overview} turnaround={!!turnaround}
        directOnly={photoOutfit || !!studioAsset && !!usingImage && requestIds.length <= 1 && (!requestIds.length || exactSelection)}
        count={requestIds.length} writing={writesPrompts} retryWriting={!!previewError && writesPrompts}
        directLabel={directLabel} directIssue={outfitIssue || (useDirection ? direction.issue : undefined)} manual={direction?.manual} start={start}
        disabled={controlsDisabled} previewDisabled={previewDisabled}
        directDisabled={!!outfitIssue || !canSubmitDirect || !!invalidDirect || (loadingDefault && !useDirection && !photoOutfit)} />
      </footer>}
    </section>
    </PromptRevisionContext.Provider>
  )
}
