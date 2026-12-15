import { includedProps, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import React from 'react'
import { createPortal } from 'react-dom'
import { IconAdjustmentsHorizontal, IconBox, IconBuildingSkyscraper, IconPhoto, IconStack2, IconUser } from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { useCanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import InlineParameterBar from '../generationCanvas/nodes/InlineParameterBar'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { activeDramaGenerationAssets, buildDramaGenerationPlan, cleanDramaErrorText, dramaGenerationErrorText, dramaReferenceCount, type DramaReferenceOverrides } from './generation'
import { runPersistentDramaBatch, savedDramaBatchAssetIds } from './generationBatchPersistence'
import { directDramaImageWriting, rawDirectDramaImageWriting, planDramaPromptWriting } from './generationReferences'
import { BatchAssetReferences, BatchReferenceSummary } from './BatchAssetReferences'
import { buildCharacterGroups, type CharacterGroup } from './characterLooks'
import { ProjectGenerationScope } from './ProjectGenerationScope'
import { groupProjectGenerationScope } from './generationScopeGroups'
import { assetNeedsWriting, type DramaAsset } from './model'
import { bindDramaImage, type DramaImageRef } from './persistence'
import { useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from './librarySession'
import { followProject, PromptSkillPicker } from './PromptSkillPicker'
import { applyDramaNegativePrompt, dramaWritingSource, prepareDramaImageWriting, resolveDramaImageWriting, storeDramaSkillPrompt, type DramaImageWriting, type ImagePromptText, type StoredImagePrompt } from './generationWriting'
import { DramaWritingPreview } from './DramaWritingPreview'
import { SavedGenerationPrompts } from './SavedGenerationPrompts'
import { activeSavedGenerationPromptWriting, reusableSavedSkillWriting, type SavedGenerationPromptDrafts, type SavedGenerationPromptSource } from './savedGenerationPromptDraft'
import { DramaExecutionPicker } from './DramaExecutionPicker'
import { canvasExecutionChoice, dramaExecutionLabel, type DramaExecutionSelection } from './dramaExecutionSelection'
import { comfyWorkflowTakesPrompt } from '../generationCanvas/runner/promptRequirement'
import { useDramaImageParameters } from './useDramaImageParameters'
import { DramaPreviewImage } from './DramaPreviewImage'
import { canSubmitDramaGenerationReview, getDramaGenerationPreview, inspectDramaSubmission } from './generationPreviewSession'
import { isFinalDramaTurnaround } from '../../../electron/shared/drama/imageVersions'
import './generationPanel.css'

const existing = { value: 'asset:existing-prompts', label: '直接使用资产卡现有提示词' }
const noSavedPromptDrafts: SavedGenerationPromptDrafts = {}
const categoryIcons = { character: IconUser, scene: IconBuildingSkyscraper, prop: IconBox }
function BatchAssetThumb({ asset, doc }: { asset: DramaAsset; doc: LibraryDocument }) {
  const record = doc.generation[asset.id]
  const image = record?.selected || record?.provisional
  const Icon = categoryIcons[asset.category]
  return <span className="drama-batch-thumb" aria-hidden="true" data-drama-preview-src={image?.url} data-drama-preview-label={asset.name} data-drama-preview-asset={asset.id}>
    {image?.url ? <img loading="lazy" alt="" src={image.url} title={record?.selected ? '定稿图' : '暂选图'} /> : <Icon size={16} />}
  </span>
}
export type TurnaroundDraft = { assetId: string; source: DramaImageRef; prompt: string; negativePrompt?: string; fromVersion?: boolean }

export function GenerationPanel({
  doc,
  session,
  initialIds,
  force,
  retryOnly = false,
  projectMissing,
  characterGroups,
  turnaround,
  onTurnaroundChange,
  versionPrompt,
  close,
  started,
  notify,
}: {
  doc: LibraryDocument
  session: LibrarySession
  initialIds: string[]
  force: boolean
  retryOnly?: boolean
  projectMissing: boolean
  characterGroups: CharacterGroup[]
  turnaround?: TurnaroundDraft
  onTurnaroundChange: (draft: TurnaroundDraft) => void
  versionPrompt?: StoredImagePrompt
  close: () => void
  started: (assetNames: string) => void
  notify: (message: string) => void
}) {
  const previews = getDramaGenerationPreview(session.projectId)
  const preview = React.useSyncExternalStore(previews.subscribe, previews.snapshot)
  const language = doc.imagePromptLanguage ?? 'en'
  const matchingPreview = (preview.context?.imagePromptLanguage ?? 'en') === language
  React.useEffect(() => previews.invalidateLanguage(language), [previews, language])
  const active = useActiveDramaGenerationAssets(session.projectId)
  const restored = !turnaround && matchingPreview ? preview.context : undefined
  const [showSettings, setShowSettings] = React.useState(!!restored && !restored.overview)
  const overview = projectMissing && !showSettings
  const review = restored ? preview.review : undefined
  const inlineReview = !!review && !review.projectPlan
  const writingInProgress = !!restored && preview.status === 'running'
  const [ids, setIds] = React.useState(restored?.ids ?? initialIds)
  const [pause, setPause] = React.useState(restored?.pause ?? projectMissing)
  const [portraitApproval, setPortraitApproval] = React.useState<typeof restored>()
  const [referenceOverrides, setReferenceOverrides] = React.useState<DramaReferenceOverrides>(restored?.referenceOverrides ?? {})
  const [outfitReferences, setOutfitReferences] = React.useState<DramaReferenceOverrides>(restored?.outfitReferences ?? {})
  const [outfitNotes, setOutfitNotes] = React.useState<Record<string, string>>(restored?.outfitNotes ?? {})
  const [assetPromptDrafts, setAssetPromptDrafts] = React.useState<Record<string, string>>(restored?.assetPromptDrafts ?? {})
  const [directDrafts, setDirectDrafts] = React.useState<NonNullable<typeof restored>['directDrafts']>(restored?.directDrafts)
  const [savedPromptDrafts, setSavedPromptDrafts] = React.useState(restored?.savedPromptDrafts ?? noSavedPromptDrafts)
  const [versionDraft, setVersionDraft] = React.useState<ImagePromptText | undefined>(restored?.versionDraft)
  const changeAssetPrompt = (id: string, value?: string) => setAssetPromptDrafts(old => {
    const next = { ...old }
    if (value === undefined) delete next[id]
    else next[id] = value
    return next
  })
  const [importingReference, setImportingReference] = React.useState(false)
  const [parameterHost, setParameterHost] = React.useState<HTMLDivElement | null>(null)
  const [workspaceDialog, setWorkspaceDialog] = React.useState<HTMLDialogElement | null>(null)
  const sheetRef = React.useCallback((element: HTMLElement | null) => setWorkspaceDialog(element?.closest('dialog') ?? null), [])
  const [submitting, setSubmitting] = React.useState(false)
  const sending = submitting || writingInProgress
  const [selection, setSelection] = React.useState(restored?.selection ?? (versionPrompt ? existing.value : followProject))
  const [skillChosen, setSkillChosen] = React.useState(restored?.skillChosen ?? false)
  const [writer, setWriter] = React.useState<DramaExecutionSelection | undefined>(restored?.writer)
  const [writerAvailable, setWriterAvailable] = React.useState(false)
  const [projectDefault, setProjectDefault] = React.useState<string | undefined>(restored?.projectDefault)
  const [overviewSelection, setOverviewSelection] = React.useState<boolean>()
  const [overviewSkillMissing, setOverviewSkillMissing] = React.useState(false)
  const [importing, setImporting] = React.useState(false)
  const [skillUnavailable, setSkillUnavailable] = React.useState(false)
  const progress = writingInProgress ? preview.progress : ''
  const [submitError, setError] = React.useState('')
  React.useEffect(() => {
    if (!overview || selection !== followProject || review || writingInProgress) return
    let live = true
    setOverviewSelection(undefined)
    const api = getDesktopBridge()?.dramaAssets
    if (!api) { setError('无法读取项目当前的写词 Skill。'); return }
    void api.listWritingSkills(session.projectId).then(inventory => {
      if (live) {
        setProjectDefault(inventory.projectDefault || '')
        setOverviewSkillMissing(!!inventory.unavailable)
        const useCards = !inventory.hasWritingSelection || (inventory.inheritedFromImport &&
          !doc.library.assets.some(asset => initialIds.includes(asset.id) && assetNeedsWriting(asset)))
        const useWriter = skillChosen || (restored ? restored.writesPrompts : !useCards)
        setOverviewSelection(useWriter)
        if (!useWriter && !restored) setSelection(existing.value)
      }
    }).catch(e => { if (live) setError(cleanDramaErrorText(String(e))) })
    return () => { live = false }
  }, [overview, review, restored, selection, session.projectId, skillChosen, writingInProgress, doc.library.assets, initialIds])
  const previewError = restored && preview.status === 'failed'
    ? (/\bprofile_mismatch\b/i.test(preview.error) ? '写词助手的项目配置尚未就绪，请稍后重试。' : cleanDramaErrorText(preview.error)) : ''
  const error = submitError || (previewError && '预览未完成，图片任务尚未提交。' + previewError)
  const pending = React.useRef<AbortController | null>(null)
  React.useEffect(() => () => pending.current?.abort(), [])
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const { preferences } = useCanvasAssistantPreferences(session.projectId, canvasId)
  const writingExecution = writer ?? canvasExecutionChoice(preferences)
  const assets = doc.library.assets
  const byId = new Map(assets.map(a => [a.id, a]))
  const followingProject = selection === followProject
  const savedSource: SavedGenerationPromptSource = selection === existing.value
    ? { kind: 'asset' } : { kind: 'skill', id: followingProject ? projectDefault : selection }
  const useProjectWriting = !overview || (review ? restored?.writesPrompts : overviewSelection)
  const canWriteMissing = !turnaround && !versionPrompt && selection !== existing.value &&
    (!followingProject || projectDefault !== undefined && useProjectWriting === true)
  const editingAssetText = !overview && !turnaround && !versionPrompt && selection === existing.value
  const turnaroundRequest = turnaround && { assetId: turnaround.assetId, sourceMediaKey: turnaround.source.mediaKey, prompt: turnaround.prompt,
    negativePrompt: turnaround.negativePrompt, fromVersion: turnaround.fromVersion }
  const batch = review && restored ? restored : { ids, force, pause, writesPrompts: canWriteMissing, referenceOverrides, outfitReferences }
  const batchReferences = React.useMemo(() => Object.fromEntries(
    Object.entries(batch.referenceOverrides ?? {}).filter(([id]) => batch.ids.includes(id)),
  ), [batch.referenceOverrides, batch.ids])
  const batchOutfits = React.useMemo(() => Object.fromEntries(
    Object.entries(batch.outfitReferences ?? {}).filter(([id]) => !versionPrompt && !turnaround && batch.ids.includes(id)),
  ), [batch.outfitReferences, batch.ids, versionPrompt, turnaround])
  const hasOutfitImage = Object.keys(batchOutfits).length > 0
  const savedEdits = new Map<string, DramaImageWriting>()
  if (!turnaround && !versionPrompt && Object.keys(savedPromptDrafts).length) {
    for (const id of batch.ids) {
      const asset = byId.get(id)
      const record = doc.generation[id]
      if (!asset || record?.runId && (record.status === 'running' || record.status === 'recoverable')) continue
      const writing = activeSavedGenerationPromptWriting(doc, asset, savedSource, savedPromptDrafts)
      if (writing) savedEdits.set(id, writing)
    }
  }
  const activeDrafts: Record<string, string> = {}
  const effectiveOutfitNotes = { ...outfitNotes }
  if (editingAssetText) {
    for (const [id, draft] of Object.entries(assetPromptDrafts)) {
      const asset = byId.get(id)
      const record = doc.generation[id]
      if (!asset || !batch.ids.includes(id)) continue
      if (record?.runId && (record.status === 'running' || record.status === 'recoverable')) continue
      if (batchOutfits[id]) effectiveOutfitNotes[id] ??= draft
      else activeDrafts[id] = draft
    }
  }
  const reviewReferenceIds = React.useMemo(() => {
    if (!projectMissing) return undefined
    const sources = new Set(assets.filter(isProductionAsset).flatMap(a => a.dependencies.map(link => link.sourceId)))
    return new Set(assets.filter(a => a.category === 'character' && sources.has(a.id)).map(a => a.id))
  }, [assets, projectMissing])
  const scope = { projectId: session.projectId, assetIds: batch.ids, regenerateIds: batch.force ? batch.ids : undefined, retryOnly, pauseForLead: batch.pause, writeMissingPrompts: batch.writesPrompts,
    reviewedWriting: review?.writing,
    versionPromptAssetId: versionPrompt?.assetId, turnaround: turnaroundRequest, referenceOverrides: batchReferences, outfitReferences: batchOutfits,
    outfitNotes: effectiveOutfitNotes, assetPromptDrafts: { ...activeDrafts, ...Object.fromEntries(Array.from(savedEdits, ([id, writing]) => [id, writing.prompt])) }, reviewReferenceIds }
  const plan = buildDramaGenerationPlan(assets, doc.generation, { ...scope, savedBatchAssetIds: savedDramaBatchAssetIds(doc, retryOnly) }, active)
  const requestIds = plan.waves.flat()
  const planned = requestIds.map(id => byId.get(id)!)
  const { notes, skillAssets } = planDramaPromptWriting(planned, batch.ids, doc.generation, batchReferences,
    turnaround || versionPrompt ? undefined : effectiveOutfitNotes, !canWriteMissing, batchOutfits)
  const exactSelection = !projectMissing && requestIds.length > 0 && requestIds.length === batch.ids.length && requestIds.every(id => batch.ids.includes(id))
  const canSubmitOutfit = exactSelection && planned.every(asset => {
    const id = asset.id
    return notes[id] !== undefined || (asset.category === 'character' && activeDrafts[id] !== undefined && (batchReferences[id] || asset.dependencies.length > 0))
  })
  const hasPendingRun = ids.some(id => {
    const record = doc.generation[id]
    return record?.runId && (record.status === 'running' || record.status === 'recoverable')
  })
  const showAssetSubmit = editingAssetText && !projectMissing && !canSubmitOutfit && !hasPendingRun
  const emptySavedEdit = batch.ids.find(id => savedEdits.get(id)?.prompt.trim() === '')
  const needsProjectDefault = canWriteMissing && followingProject && skillAssets.length > 0
  const loadingDefault = !turnaround && !versionPrompt && followingProject && (projectDefault === undefined || overview && overviewSelection === undefined)
  const chosenSkill = canWriteMissing && savedSource.kind === 'skill' ? savedSource.id : undefined
  const savedSkillPrompts = new Map<string, DramaImageWriting>()
  if (chosenSkill !== undefined) {
    for (const asset of skillAssets) {
      // A new wardrobe or reference request needs its own instructions. Explicit
      // adoptions above still take precedence over any automatic reuse.
      if (savedEdits.has(asset.id) || notes[asset.id] !== undefined || batchOutfits[asset.id] || batchReferences[asset.id]) continue
      const saved = reusableSavedSkillWriting(doc, asset, chosenSkill, !overview && batch.ids.includes(asset.id))
      if (saved && saved.promptSkillId === undefined && (asset.dependencies.length || includedProps(asset.id, assets).length)) continue
      if (saved) savedSkillPrompts.set(asset.id, saved)
    }
  }
  const unwrittenAssets = skillAssets.filter(asset => !savedSkillPrompts.has(asset.id) && !savedEdits.has(asset.id))
  const writesPrompts = canWriteMissing && unwrittenAssets.length > 0
  const missingWritingSkill = overview && followingProject ? overviewSkillMissing : skillUnavailable
  const referenceCounts = turnaround ? [1] : requestIds.map(id => dramaReferenceCount(byId.get(id)!, doc.generation, batchReferences, batchOutfits))
  const hasLeadToReview = requestIds.some(id => (reviewReferenceIds?.has(id) || byId.get(id)?.isLead && !byId.get(id)?.dependencies.some(link => link.sourceId))
    && !doc.generation[id]?.selected)
  const { model, imageSettings, imagesPerAsset, barProps, mixedModes, unsupportedTurnaround, unsupportedReferences } = useDramaImageParameters(referenceCounts, !!turnaround,
    (canWriteMissing && skillAssets.length > 0) || !!versionPrompt || !!turnaround?.fromVersion, restored?.imageMeta)
  const modelKey = model?.modelKey || model?.value
  const modelVendor = model?.vendor
  const addNegative = (text: DramaImageWriting) => typeof imageSettings.negative_prompt === 'string'
    ? applyDramaNegativePrompt(text, imageSettings.negative_prompt, language) : text
  const directInputs = (asset: DramaAsset, verbatim: boolean) => {
    const id = asset.id
    const clothing = batchOutfits[id]
    const exactNote = verbatim && !clothing && !editingAssetText
    const draft = exactNote ? outfitNotes[id] : activeDrafts[id]
    const raw = rawDirectDramaImageWriting(asset, notes[id], clothing, assets, draft)
    const stateNegative = asset.statePrompts?.[0]?.negativePrompt
    const source = JSON.stringify([language, raw.prompt, imageSettings.negative_prompt, clothing?.image.mediaKey,
      ...(stateNegative ? [stateNegative] : [])])
    const edited = directDrafts?.[id]
    return { draft, raw, source, edit: edited?.source === source ? edited.text : undefined }
  }
  const directText = (asset: DramaAsset, verbatim: boolean) => {
    const { draft, edit } = directInputs(asset, verbatim)
    if (edit) return resolveDramaImageWriting({ ...edit, profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' } }, language)
    return addNegative(directDramaImageWriting(asset, notes[asset.id], batchOutfits[asset.id], assets, draft, language))
  }
  const skillPromptRows = [...savedSkillPrompts].map(([id, saved]) => {
    const draftKey = JSON.stringify(['skill', chosenSkill, id])
    const sourceKey = JSON.stringify([saved.prompt, saved.negativePrompt])
    const draft = directDrafts?.[draftKey]
    const edit = draft?.source === sourceKey ? draft.text : undefined
    const writing: DramaImageWriting = edit ? { ...saved, ...edit,
      promptLanguage: edit.prompt === saved.prompt ? saved.promptLanguage : undefined,
      profile: { mode: 'asset', source: '本次手动编辑', fingerprint: '' },
      editedFrom: saved.profile.mode === 'asset' ? saved.editedFrom : saved.profile } : saved
    return { id, name: byId.get(id)!.name, prompt: writing.prompt, negativePrompt: writing.negativePrompt,
      source: dramaWritingSource(saved), sourceKey, draftKey, modified: !!edit,
      submission: inspectDramaSubmission(() => {
        const resolved = resolveDramaImageWriting(writing, language)
        return edit ? resolved : addNegative(resolved)
      }) }
  })
  const reviewedSkillPrompts = new Map(skillPromptRows.map(row => [row.id, row.submission]))
  const invalidSkillPrompt = skillPromptRows.find(row => row.submission.issue || !row.submission.writing?.prompt.trim())
  const canSubmitSaved = exactSelection && !hasPendingRun && requestIds.every(id => savedEdits.has(id) || reviewedSkillPrompts.has(id))
  const canSubmitDirect = canSubmitSaved || canSubmitOutfit || (showAssetSubmit && exactSelection)
  const savedSubmission = (id: string) => savedEdits.get(id) ?? reviewedSkillPrompts.get(id)?.writing
  const editableSkillRows = skillPromptRows.filter(row => !overview && (row.modified || skillChosen && savedSkillPrompts.get(row.id)?.promptSkillId !== undefined))
  const statePrompt = versionPrompt && 'stateLabel' in versionPrompt ? versionPrompt : undefined
  const storedText = versionDraft ?? versionPrompt
  const specialSource: DramaImageWriting | undefined = turnaround
    ? { prompt: turnaround.prompt, negativePrompt: turnaround.negativePrompt,
        profile: { mode: 'asset', source: turnaround.fromVersion ? '图片版本提示词' : '图片节点 · 人物三视图', fingerprint: '' } }
    : storedText && { prompt: storedText.prompt, negativePrompt: storedText.negativePrompt,
        ...(statePrompt?.prompt === storedText.prompt && { promptLanguage: statePrompt.promptLanguage }),
        profile: { mode: 'asset', source: statePrompt ? '资产状态提示词' : '图片版本提示词', fingerprint: '' } }
  const specialPreview = specialSource && inspectDramaSubmission(() => addNegative(resolveDramaImageWriting(specialSource, language)))
  const reviewedTexts = new Map(Array.from(review?.writing ?? [], ([id, draft]) => {
    const record = review?.document.generation[id]
    const frozen = record?.status === 'running' && !!record.runId
    return [id, inspectDramaSubmission(() => frozen ? draft : resolveDramaImageWriting(draft, language))]
  }))
  const invalidReview = [...reviewedTexts].find(([, value]) => value.issue)
  React.useEffect(() => {
    setError('')
    const failed = previews.snapshot()
    if (turnaround || failed.status !== 'failed') return
    const source = failed.context
    if (ids !== source.ids || selection !== source.selection || skillChosen !== !!source.skillChosen || pause !== source.pause || referenceOverrides !== source.referenceOverrides || outfitNotes !== source.outfitNotes || assetPromptDrafts !== source.assetPromptDrafts || outfitReferences !== source.outfitReferences || versionDraft !== source.versionDraft || directDrafts !== source.directDrafts || (source.savedPromptDrafts ?? noSavedPromptDrafts) !== savedPromptDrafts ||
        (writer && writer !== source.writer) || (modelKey && (modelKey !== source.target.modelKey || modelVendor !== source.target.vendor))) {
      previews.clear()
    }
  }, [previews, ids, selection, skillChosen, pause, writer, modelKey, modelVendor, turnaround, referenceOverrides, outfitReferences, outfitNotes, assetPromptDrafts, versionDraft, directDrafts, savedPromptDrafts])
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
  const plannedSet = new Set(requestIds)
  const characterCount = scopeGroups.filter(group => group.character && group.rows.some(row => plannedSet.has(row.asset.id))).length
  const start = async (direct = false) => {
    const target = review?.target ?? (model && { modelKey: model.modelKey || model.value, vendor: model.vendor, label: model.label, parameters: imageSettings })
    if (pending.current || sending || !target) return
    setError('')
    if (emptyPromptId || invalidReview || (!review && (emptySavedEdit || invalidSkillPrompt)) || specialPreview?.issue || needsPortraitApproval) return
    if (direct && (!canSubmitDirect || review)) return
    if ((direct || overview) && comfyWorkflowTakesPrompt(model?.meta) === false) {
      setError('这个工作流不接收提示词，请选择支持提示词的图片模型。')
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
          : stored ? addNegative(resolveDramaImageWriting(stored, language)) : directText(asset, false))
        if (!resolved.writing) throw new Error('「' + asset.name + '」' + resolved.issue)
        const text = resolved.writing
        if (!text.prompt.trim()) throw new Error('缺少图片提示词：' + asset.name)
        const negative = replay ? record.runSettings?.imageSettings?.negative_prompt : undefined
        writing.set(asset.id, typeof negative === 'string' ? applyDramaNegativePrompt(text, negative) : text)
      }
      const resume = planned.some(asset => doc.generation[asset.id]?.status === 'running' && doc.generation[asset.id]?.runId)
      return { document: doc, target, writing, writer: writesPrompts ? dramaExecutionLabel(writingExecution) : '', referenceOverrides: batchReferences, outfitReferences: batchOutfits,
        ...(projectMissing && { projectPlan: plan, imagesPerAsset: resume ? undefined : imagesPerAsset }) }
    }
    if (!turnaround && !review && !direct) {
      previews.start({ initialIds, ids, force, retryOnly, projectMissing, overview, pause, writesPrompts, selection, skillChosen, writer: writingExecution, projectDefault, target, imageMeta: barProps.meta, versionPrompt, versionDraft, imagePromptLanguage: language, referenceOverrides, outfitReferences, outfitNotes, assetPromptDrafts, directDrafts, savedPromptDrafts }, async (signal, onStatus) => {
        let skillId = selection
        if (needsProjectDefault) {
          const api = getDesktopBridge()?.dramaAssets
          if (!api) throw new Error('无法读取项目当前的写词 Skill。')
          skillId = await api.getWritingDefault(session.projectId) || ''
          signal.throwIfAborted()
          if (skillId !== projectDefault) {
            setProjectDefault(skillId)
            throw new Error('项目写词 Skill 已变化，请核对后重新预览。')
          }
        }
        if (!requestIds.length) throw new Error('当前范围没有可生成的资产。')
        if (comfyWorkflowTakesPrompt(model?.meta) === false) throw new Error('这个工作流不接收提示词，请选择可使用提示词的图片模型。')
        const writing = new Map<string, DramaImageWriting>()
        if (versionPrompt && specialSource) writing.set(versionPrompt.assetId, specialSource)
        if (writesPrompts) {
          const prepared = await prepareDramaImageWriting({
            assets: unwrittenAssets, projectId: session.projectId, canvasId, preferences, doc, referenceOverrides: batchReferences, outfitReferences: batchOutfits, outfitNotes: notes,
            promptSkillId: skillId, writingExecution, imageTarget: { ...target,
              parameters: Object.fromEntries(Object.entries(target.parameters).filter(([key, value]) =>
                key !== 'negative_prompt' && value !== '' && value != null)) },
            signal, onStatus,
            savePrompt: (id, writing) => session.update(current => {
              signal.throwIfAborted()
              if (!current || !current.library.assets.some(asset => asset.id === id && !asset.archived)) throw new Error('资产已移除，请重新选择。')
              return storeDramaSkillPrompt(current, id, writing)
            }),
          })
          for (const asset of unwrittenAssets) {
            const text = prepared.get(asset.id)
            if (!text?.prompt.trim()) throw new Error('缺少该资产的写词结果：' + asset.name)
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
      if (!current) throw new Error('资产库已关闭。')
      if ((current.imagePromptLanguage ?? 'en') !== language) {
        previews.invalidateLanguage(current.imagePromptLanguage ?? 'en')
        throw new Error('项目生图语言已更改，请按当前设置重新核对提示词。')
      }
      const currentPlan = buildDramaGenerationPlan(current.library.assets, current.generation,
        { ...scope, savedBatchAssetIds: savedDramaBatchAssetIds(current, retryOnly) }, activeDramaGenerationAssets(session.projectId))
      const submittingIds = currentPlan.waves.flat()
      if (!submittingIds.length) throw new Error(currentPlan.blocked[0]?.reason || '当前范围没有可生成的资产。')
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
          (!review && submittingIds.length !== requestIds.length) || editedIds.some(id => !submittingIds.includes(id)) ||
          !canSubmitDramaGenerationReview(submission, current, submittingIds))) {
        if (review && !editedIds.length) previews.clear()
        throw new Error(review ? '本批资产或参考图在预览期间已更新，请重新预览。' : '本次资产或参考图已变化，请核对后再生成。')
      }
      const name = current.library.assets.find(asset => asset.id === submittingIds[0])!.name
      assetNames = submittingIds.length === 1 ? '「' + name + '」' : '「' + name + '」等 ' + submittingIds.length + ' 项'
      const summary = await runPersistentDramaBatch(session, {
        assets: current.library.assets,
        ...scope,
        imagePromptLanguage: language,
        modelKey: target.modelKey,
        vendor: target.vendor,
        // Each reviewed asset already carries the effective text, including any last-minute edits.
        imageSettings: submission ? Object.fromEntries(Object.entries(target.parameters).filter(([key]) => key !== 'negative_prompt')) : target.parameters,
        readRecords: session.records,
        onUpdate: session.record,
        bindImage: bindDramaImage,
        reviewedWriting: submission?.writing,
        onReady: () => {
          controller.signal.throwIfAborted()
          pending.current = null
          if (submission && !turnaround) previews.clear()
          started(assetNames)
        },
      }, review && !turnaround ? previews.checkpointId() : undefined)
      const records = session.records()
      const awaitingChoice = summary.completed.filter(id => !records[id]?.selected).length
      const failed = summary.failed.filter(id => records[id]?.status !== 'recoverable')
      const recoverable = [...summary.failed, ...summary.partial].filter(id => records[id]?.status === 'recoverable')
      const issueId = summary.failed[0] || summary.partial[0]
      const reason = recoverable.length ? '进度已保存，点「继续本批出图」可先找回原任务结果。'
        : submittingIds.length === 1 && issueId ? dramaGenerationErrorText(records[issueId]) : ''
      if (turnaround && summary.completed.includes(turnaround.assetId)) {
        const updated = session.records()[turnaround.assetId]
        const selected = updated?.selected?.mediaKey
        notify(assetNames + (selected && selected !== before?.selected?.mediaKey && updated.turnaroundSources?.[selected] === turnaround.source.mediaKey
          ? '三视图已生成，并已用作角色正式资产。'
          : '三视图已生成，在角色详情中点「用作正式资产」即可选用。'))
        return
      }
      notify(
        assetNames + ' · 本批已出图 ' +
          summary.completed.length +
          ' 项' + (awaitingChoice ? '（' + awaitingChoice + ' 项待选定稿）' : '') +
          (summary.partial.length ? '，' + summary.partial.length + ' 项已部分出图' : '') +
          (recoverable.length ? '，' + recoverable.length + ' 项待找回' : '') +
          (failed.length ? '，失败 ' + failed.length + ' 项' : '') +
          (summary.stoppedIds?.length ? '，已停止 ' + summary.stoppedIds.length + ' 项未开始资产' : '') +
          (summary.blocked.length ? '，受阻 ' + summary.blocked.length + ' 项' : '') +
          (summary.pausedIds.length ? '。选定参考资产的定稿图后可继续。' : '。') + reason,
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
  const writingPreview = review && <DramaWritingPreview onEdit={previews.editWriting} disabled={sending} referencesAfterPrompt={inlineReview}
        renderReference={id => <BatchReferenceSummary doc={review.document} assetIds={[id]} overrides={review.referenceOverrides} outfitReferences={review.outfitReferences} />}
        items={Array.from(review.writing, ([id, text]) => {
          const original = preview.status === 'ready' ? preview.originals.get(id) : undefined
          const record = review.document.generation[id]
          return { id, name: byId.get(id)?.name ?? id, prompt: text.prompt, negativePrompt: text.negativePrompt,
            source: (original ?? text).profile.source, submission: reviewedTexts.get(id), modified: !!original && original !== text, locked: record?.status === 'running' && !!record.runId }
        })} />
  const reviewTitle = projectMissing && overview ? '核对生成清单' : '确认生图提示词'
  const reviewFooter = review && <footer className="drama-batch-footer">
    {error && <p role="alert">{error}</p>}
    {emptyPromptId && <p role="status">请填写「{byId.get(emptyPromptId)?.name ?? emptyPromptId}」的成品提示词。</p>}
    {invalidReview && <p role="alert">请核对「{byId.get(invalidReview[0])?.name}」的提示词。{invalidReview[1].issue}</p>}
    {!error && !requestIds.length && <p role="status">{plan.blocked[0]?.reason || '当前范围没有可生成的资产。'}</p>}
    <button type="button" onClick={close}>关闭</button>
    <button disabled={sending} onClick={() => { previews.clear(); setError('') }}>{editedIds.length ? '放弃修改并返回' : '返回调整'}</button>
    <button className="primary" disabled={sending || !requestIds.length || !!emptyPromptId || !!invalidReview || needsPortraitApproval} onClick={() => void start()}>确认生成 {review.projectPlan ? review.writing.size : requestIds.length} 项</button>
  </footer>
  if (review && !inlineReview) {
    return <section className="drama-sheet drama-batch-sheet is-review" aria-label={reviewTitle} onBlurCapture={previews.flushEdits}>
      <header><h2>{reviewTitle}</h2></header>
      <div className="drama-batch-body">
      <p>图片模型 · {review.target.label}{review.writer && <><br />所选写词模型 · {review.writer}</>}</p>
      {review.projectPlan && <>
        <h3>本次生成 {review.writing.size} 项{review.imagesPerAsset ? ` · 每项 ${review.imagesPerAsset} 张 · 预计 ${review.writing.size * review.imagesPerAsset} 张` : ''}</h3>
        <ProjectGenerationScope groups={scopeGroups} plan={review.projectPlan} selected={batch.ids} />
      </>}
      {writingPreview}
      {!!unlinkedLooks.length && <label className="drama-check drama-batch-pause">
        <input type="checkbox" checked={!needsPortraitApproval} disabled={sending} onChange={event => setPortraitApproval(event.target.checked ? restored : undefined)} />
        确认按当前参考设置生成这 {unlinkedLooks.length} 套未指定同角色底图的造型
      </label>}
      {!!unlinkedLooks.length && <small>需要沿用同一张脸时，返回调整，在角色原型设置中选择底图。</small>}
      </div>
      {reviewFooter}
    </section>
  }
  const selectedIds = ids.filter(id => byId.has(id))
  const inlinePrompts = editingAssetText || canSubmitOutfit ? selectedIds.flatMap(id => {
    if (savedEdits.has(id)) return []
    const asset = byId.get(id)!
    const record = doc.generation[id]
    if (record?.runId && (record.status === 'running' || record.status === 'recoverable')) return []
    const { raw, source, edit } = directInputs(asset, true)
    const submission = inspectDramaSubmission(() => directText(asset, true))
    const negative = typeof imageSettings.negative_prompt === 'string' ? imageSettings.negative_prompt : raw.negativePrompt
    const prompt = edit?.prompt ?? activeDrafts[id] ?? submission.writing?.prompt ?? raw.prompt
    const negativePrompt = edit ? edit.negativePrompt : submission.writing?.negativePrompt ?? negative
    return [{ id, name: asset.name, prompt, negativePrompt, source: raw.profile.source, sourceKey: source,
      submission, modified: !!edit || activeDrafts[id] !== undefined }]
  }) : []
  const invalidDirect = inlinePrompts.find(item => plannedSet.has(item.id) && (item.submission.issue || !item.submission.writing?.prompt.trim()))
  const firstName = byId.get(selectedIds[0])?.name
  const assetTitle = selectedIds.length > 1 ? `${firstName} 等 ${selectedIds.length} 项资产` : firstName || '选择资产'
  const finalizedCount = overview ? assets.filter(asset => isProductionAsset(asset) && doc.generation[asset.id]?.selected?.url).length : 0
  const blockedList = plan.blocked.length > 0 && <ul className="drama-batch-issues">
    {plan.blocked.map(item => <li key={item.id}>{byId.get(item.id)?.name} · {item.reason}</li>)}
  </ul>
  const waves = plan.waves.length > 1 && plan.waves.map((wave, i) => (
    <div key={i} className="drama-batch-wave">
      <h3>{i === 0 ? '先制作' : '第 ' + (i + 1) + ' 批 · 参考图就绪后'}</h3>
      <ul>{wave.map(id => <li key={id}><BatchAssetThumb asset={byId.get(id)!} doc={doc} />{byId.get(id)?.name}</li>)}</ul>
    </div>
  ))
  return (
    <section className={'drama-sheet drama-batch-sheet' + (inlineReview ? ' is-review is-inline-review' : turnaround ? ' is-turnaround' : overview ? ' is-overview' : '')}
      aria-label={inlineReview ? reviewTitle : turnaround ? '生成角色三视图' : '批量出图计划'} ref={sheetRef} onBlurCapture={inlineReview ? previews.flushEdits : undefined}>
      <header>
        <h2><IconPhoto size={22} aria-hidden="true" /><span>{projectMissing ? '生成全剧缺失素材' : turnaround ? '生成角色三视图' : assetTitle}</span></h2>
      </header>
      <div className="drama-batch-body">
      <div className="drama-batch-columns">
      <div className="drama-batch-plan">
      {inlineReview ? <>
        <h3 className="drama-batch-section-title"><IconStack2 size={18} />本次资产</h3>
        {selectedIds.length === 1 && <ul className="drama-batch-other-assets">
          <li><BatchAssetThumb asset={byId.get(selectedIds[0])!} doc={doc} /><span>{firstName}</span></li>
        </ul>}
        <div className="drama-batch-inline-writing">{writingPreview}</div>
      </> : <>
      {turnaround ? <p className="drama-turnaround-note">{hasOfficialSheet
        ? '新三视图会加入候选，可在角色详情中更换正式资产。'
        : '首次生成单张三视图会自动用作正式资产。生成多张时，可在角色详情中选用。'}</p> : <>
      {overview ? <>
        <h3 className="drama-batch-section-title">待生成 {planned.length} 项</h3>
        <dl className="drama-batch-counts">
          {(['character', 'scene', 'prop'] as const).map(category => {
            const Icon = categoryIcons[category]
            return <div key={category}>
              <dt><Icon size={15} aria-hidden="true" />{category === 'character' ? '人物造型' : category === 'scene' ? '场景' : '道具'}</dt>
              <dd>{category === 'character' ? `${characterCount} 个角色 · ${planned.filter(asset => asset.category === category).length} 套` : planned.filter(asset => asset.category === category).length}</dd>
            </div>
          })}
        </dl>
        {finalizedCount > 0 && <small>已跳过 {finalizedCount} 项定稿素材。</small>}
      </> : <h3 className="drama-batch-section-title"><IconStack2 size={18} />本次资产</h3>}
      {(projectMissing || initialIds.length > 1 || !ids.length) && <details className="drama-batch-targets">
        <summary>选择资产（{ids.length} 项）</summary>
        {initialIds.length > 1 && <div className="drama-batch-selection-tools">
          <button type="button" disabled={sending || ids.length === initialIds.length} onClick={() => setIds(initialIds)}>全选</button>
          <button type="button" disabled={sending || !ids.length} onClick={() => setIds([])}>清空</button>
        </div>}
        {overview ? <ProjectGenerationScope groups={scopeGroups} plan={plan} selected={ids} disabled={sending}
          onSelect={(id, checked) => setIds(old => checked ? [...old, id] : old.filter(other => other !== id))} /> : <div className="drama-batch-checklist">
        {initialIds.map((id) => byId.has(id) && (
          <label className="drama-check" key={id}>
            <input
              type="checkbox"
              disabled={sending}
              checked={ids.includes(id)}
              onChange={(e) => setIds((old) => (e.target.checked ? [...old, id] : old.filter((x) => x !== id)))}
            />
            <BatchAssetThumb asset={byId.get(id)!} doc={doc} />{byId.get(id)?.name}
          </label>
        ))}
        </div>}
      </details>}
      {!overview && !turnaround && !versionPrompt && <SavedGenerationPrompts
          assets={selectedIds.map(id => byId.get(id)!)} doc={doc}
          source={savedSource} drafts={savedPromptDrafts} submissions={reviewedSkillPrompts} onDraftsChange={setSavedPromptDrafts} disabled={sending} />}
      {!overview && ids.some(id => byId.get(id)?.category === 'character') && <BatchAssetReferences
        projectId={session.projectId} doc={doc} assetIds={ids} overrides={referenceOverrides} outfitReferences={outfitReferences} disabled={sending}
        onOutfitReferenceChange={(id, image) => setOutfitReferences(old => {
          const next = { ...old }
          if (image) next[id] = image
          else delete next[id]
          return next
        })}
        onImportingChange={setImportingReference} outfitNotes={effectiveOutfitNotes} allowOutfitNotes={!versionPrompt}
        assetPromptDrafts={editingAssetText ? assetPromptDrafts : undefined} onAssetPromptChange={changeAssetPrompt}
        savedPromptEditIds={Array.from(savedEdits.keys())}
        onOutfitNoteChange={(id, value) => setOutfitNotes(old => ({ ...old, [id]: value }))}
        onChange={(id, value) => setReferenceOverrides(old => {
          const next = { ...old }
          if (value) next[id] = value
          else delete next[id]
          return next
        })} />}
      {!overview && ids.some(id => byId.get(id)?.category !== 'character') && <ul className="drama-batch-other-assets">
        {ids.map(id => {
          const asset = byId.get(id)
          return asset && asset.category !== 'character' && <li key={id}><BatchAssetThumb asset={asset} doc={doc} /><span><small>{asset.category === 'scene' ? '场景' : '道具'}</small>{asset.name}</span></li>
        })}
      </ul>}
      {!turnaround && versionPrompt && <div className="drama-batch-inline-writing">
        <DramaWritingPreview title={statePrompt ? '本次使用的资产状态提示词' : '本次使用的图片版本提示词'} items={[{ id: versionPrompt.assetId,
          name: [byId.get(versionPrompt.assetId)?.name, statePrompt?.stateLabel].filter(Boolean).join(' · '),
          prompt: specialSource!.prompt, negativePrompt: specialSource!.negativePrompt,
          source: specialSource!.profile.source, submission: specialPreview, modified: !!versionDraft }]}
          disabled={sending} onEdit={(_, change) => setVersionDraft(change ? { ...(versionDraft ?? versionPrompt), ...change } : undefined)} />
      </div>}
      {!!editableSkillRows.length && <div className="drama-batch-inline-writing">
        <DramaWritingPreview title="本次生图提示词" items={editableSkillRows} disabled={sending} onEdit={(id, change) => {
          const row = skillPromptRows.find(item => item.id === id)!
          setDirectDrafts(old => {
            const next = { ...old }
            if (change) next[row.draftKey] = { source: row.sourceKey, text: { prompt: row.prompt, negativePrompt: row.negativePrompt, ...change } }
            else delete next[row.draftKey]
            return next
          })
        }} />
      </div>}
      {!!inlinePrompts.length && <DramaWritingPreview title="本次生图提示词" items={inlinePrompts} disabled={sending}
        onEdit={(id, change) => {
          const item = inlinePrompts.find(row => row.id === id)!
          if (!change) {
            changeAssetPrompt(id)
            setDirectDrafts(old => { const next = { ...old }; delete next[id]; return next })
          } else if (editingAssetText && !batchOutfits[id] && change.prompt !== undefined && !directDrafts?.[id]) {
            changeAssetPrompt(id, change.prompt)
          } else {
            setDirectDrafts(old => ({ ...old, [id]: { source: item.sourceKey,
              text: { prompt: item.prompt, negativePrompt: item.negativePrompt, ...change,
                ...(change.prompt === undefined && { promptLanguage: item.submission.writing?.promptLanguage }) } } }))
          }
        }} />}
      {hasLeadToReview && <label className="drama-check drama-batch-pause">
        <input type="checkbox" disabled={sending} checked={pause} onChange={e => setPause(e.target.checked)} />
        <span>{projectMissing ? '人物底图先选定稿，再生成依赖它的素材' : '主角原型出图后，由我选定稿'}</span>
      </label>}
      {overview && waves ? <details className="drama-batch-targets">
        <summary>生成顺序（{plan.waves.length} 批）</summary>{waves}
      </details> : waves}
      </>}
      {overview && blockedList ? <details className="drama-batch-targets">
        <summary>{plan.blocked.length} 项暂不能生成 · 查看原因</summary>{blockedList}
      </details> : blockedList}
      {!!plan.pausedIds.length && <p>{plan.pausedIds.length} 项留待挑选底图后制作。</p>}
      {overview && plan.blocked.some(item => item.reason === '缺少图片提示词') && <p>可在「更多设置」中为缺少提示词的素材选择写词模型。</p>}
      {!requestIds.length && !turnaround && <p>{!ids.length && initialIds.length > 0
        ? '请先勾选要生成的资产。' : '当前范围没有可提交的缺失项。'}</p>}
      </>}
      </div>
      <div className="drama-batch-settings">
      {!turnaround && !overview && <h3 className="drama-batch-section-title"><IconAdjustmentsHorizontal size={18} />生成设置</h3>}
      {canSubmitSaved ? null : canSubmitOutfit ? <small role="status">{hasOutfitImage
        ? '点「直接换装」会把角色原型图和服装参考图交给图片模型，跳过写词和预览。'
        : '按原文直接生成会把本次填写的文字发给图片模型。'}</small> : !hasOutfitImage && Object.keys(notes).length > 0 && <small role="status">{!canWriteMissing
        ? '本次换装直接使用原型图和服装要求。如需扩写，请选择具体的写词 Skill。'
        : '本次换装将使用所选写词模型。如需直接换装，请选择「直接用资产词」。'}</small>}
      {overview ? <label>本批提示词来源
        <select value={followingProject && overviewSelection === false ? existing.value : selection} disabled={sending}
          onChange={event => { setSelection(event.target.value); setSkillChosen(true) }}>
          <option value={existing.value}>直接使用资产卡现有提示词</option>
          <option value={followProject}>按项目写词设置生成提示词</option>
          {!followingProject && selection !== existing.value && <option value={selection}>使用本批选定的写词 Skill</option>}
        </select>
      </label> : turnaround ? <>
        <div className="drama-turnaround-source">
          <DramaPreviewImage src={turnaround.source.url} label={(character?.name ?? '') + ' · 定稿底图'} assetId={turnaround.assetId} sourceName={character?.name}>
            <img src={turnaround.source.url} alt="本次生成使用的定稿底图" />
          </DramaPreviewImage>
          <div><strong>{character?.name}</strong><small>定稿底图 · 本次生成参考</small></div>
        </div>
        <details open className="drama-turnaround-prompt"><summary>三视图提示词</summary>
        <DramaWritingPreview title="本次生图提示词" promptLabel="三视图提示词" items={[{ id: turnaround.assetId, name: character?.name ?? '',
          prompt: turnaround.prompt, negativePrompt: turnaround.negativePrompt, source: specialSource!.profile.source, submission: specialPreview }]}
          disabled={sending} onEdit={(_, change) => { if (change) onTurnaroundChange({ ...turnaround, ...change }) }} />
        </details>
      </> : versionPrompt ? null : <PromptSkillPicker projectId={session.projectId} value={selection} onChange={id => {
        if (inlineReview) previews.clear()
        setSelection(id)
        setSkillChosen(true)
      }}
        inlineCards label="本批生图写词 Skill" projectDefault={projectDefault} onInventoryDefault={setProjectDefault}
        existingPromptOption={existing} disabled={sending || (inlineReview && !!editedIds.length)} onImportingChange={setImporting} onSelectionUnavailable={setSkillUnavailable} />}
      <fieldset className="drama-image-parameters" disabled={sending || inlineReview}>
        <legend>图片模型与出图参数</legend>
        {barProps.modelOptions.length ? <div className="node-inline-composer__parameters">
          <InlineParameterBar {...barProps} portalTarget={parameterHost} />
        </div> : <p role="status">{barProps.modelCatalogStatus.message}</p>}
        {unsupportedReferences && !turnaround && <small role="status">{hasOutfitImage
          ? '当前模型无法接收本批全部参考图。图片换装需要同时传入角色原型图和服装图，请更换支持多图参考的图片模型。'
          : '当前模型无法使用本批参考图，请更换支持对应参考图数量的图片模型。'}</small>}
        {mixedModes && <small>本批包含有参考图和无参考图的资产，每项按自己的参考图匹配出图模式。</small>}
        {unsupportedTurnaround && <small role="status">请选择同时支持定稿图和提示词的图片模型。</small>}
      </fieldset>
      {overview && <small>{loadingDefault ? '正在读取项目写词设置…' : writesPrompts && missingWritingSkill
        ? '项目写词 Skill 不可用。可直接使用资产卡现有提示词，或在「更多设置」中更换 Skill。'
        : writesPrompts ? '按所选 Skill 写词后核对生成清单。' : '使用资产已有提示词。下一步核对角色、造型和出图数量。'}</small>}
      {workspaceDialog && createPortal(<div className="drama-parameter-popovers" ref={setParameterHost} />, workspaceDialog)}
      </div>
      {writesPrompts && !inlineReview && <div className="drama-batch-writer">
        <DramaExecutionPicker inlineModels purpose="写词" projectId={session.projectId} preferences={preferences}
          value={writingExecution} onChange={setWriter}
          disabled={sending} onAvailabilityChange={setWriterAvailable} />
      </div>}
      </div>
      </div>
      {inlineReview ? reviewFooter : <footer className="drama-batch-footer">
      {progress && <small role="status">{progress} 关闭后会在后台继续。</small>}
      {!progress && !turnaround && !overview && !error && <small>{writesPrompts && !writerAvailable && !canSubmitOutfit
        ? '请在「写词模型」中查看可用状态或更换模型。'
        : '本次计划生成 ' + requestIds.length + ' 项' + (writesPrompts ? '，预览时需为 ' + unwrittenAssets.length + ' 项写词' : canSubmitSaved ? '，沿用当前提示词' : '')}</small>}
      {projectMissing && <button type="button" className="drama-batch-options" disabled={sending || importing || importingReference}
        onClick={() => { if (preview.status === 'failed') previews.clear(); setError(''); setShowSettings(overview) }}>
        {overview ? '更多设置' : '返回批量概览'}
      </button>}
      {error && <p role="alert">{error}</p>}
      {emptySavedEdit && <p role="alert">请填写「{byId.get(emptySavedEdit)?.name}」本次使用的正向提示词。</p>}
      {invalidSkillPrompt && <p role="alert">「{invalidSkillPrompt.name}」{invalidSkillPrompt.submission.issue || '请填写正向提示词。'}</p>}
      {invalidDirect && inlinePrompts.length > 1 && <p role="alert">请核对「{invalidDirect.name}」的本次生图提示词。</p>}
      {writingInProgress && <button type="button" onClick={previews.cancel}>取消写词</button>}
      {!turnaround && preview.status === 'failed' && <button type="button" onClick={previews.clear}>放弃预览</button>}
      <button type="button" onClick={close}>{turnaround ? '返回角色详情' : '关闭'}</button>
      <button className={!writesPrompts && (canSubmitSaved || canSubmitOutfit || showAssetSubmit) ? undefined : 'primary'} onClick={() => void start()} disabled={sending || importing || importingReference || !!emptySavedEdit || !!invalidSkillPrompt || !!specialPreview?.issue || (writesPrompts && (!writerAvailable || missingWritingSkill)) || loadingDefault || !model || !requestIds.length}>
        {overview ? '核对生成清单' : turnaround ? '确认生成三视图' : previewError && writesPrompts ? '重试写词' : '预览提示词'}
      </button>
      {!retryOnly && (canSubmitSaved || canSubmitOutfit || showAssetSubmit) && <button type="button" className={writesPrompts ? undefined : 'primary'} onClick={() => void start(true)}
        disabled={loadingDefault || !canSubmitDirect || !!emptySavedEdit || !!invalidSkillPrompt || !!invalidDirect || sending || importing || importingReference || !model}>{canSubmitOutfit && !canSubmitSaved ? hasOutfitImage ? '直接换装' : '按原文直接生成' : '用当前提示词生成图片'}</button>}
      </footer>}
    </section>
  )
}
