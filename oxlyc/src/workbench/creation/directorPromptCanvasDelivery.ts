import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasEdgeMode } from '../generationCanvas/model/generationCanvasTypes'
import { useWorkbenchStore } from '../workbenchStore'
import { directorAssetId, directorReferenceSource, materializeDirectorReferenceMentions } from '../generationCanvas/model/directorReferenceMentions'
import { parseSwsPromptLayout } from '../../../electron/kanban/swsPromptLayout'
import { finalPromptArtifactFileName, videoPromptVariantMarkdown } from '../../../electron/kanban/promptMarkdown'
import { linkedMarkdownNodePatch } from '../generationCanvas/model/linkedMarkdownPrompts'
import {
  buildProjectReferenceCandidates, findMagicReferenceIntents, magicReferenceReplacement, pendingCanvasReferenceNames,
  replaceMagicReferenceOccurrences, type MagicReferenceOccurrence,
} from '../generationCanvas/nodes/magicReferenceLinks'
import { uniqueLocalReference } from '../generationCanvas/nodes/applyMagicReferences'
import { referenceAssetNode } from '../generationCanvas/nodes/magicReferenceConnection'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { isJsonRecord, parseEmbeddedJson } from './embeddedJson'
import { parseFinalVideoPromptPackage, type VideoPromptUnit } from '../../../electron/kanban/videoPromptPackage'
import type { GenerationPlan } from '../../../electron/kanban/videoUnitPlanning'
import { canRefreshDelivery, deliveryFingerprint, deliverySourceMeta } from './directorDeliveryRevision'
import { promptVariantLabel, selectedPromptVariant, type PromptVariantKey } from '../../shared/promptDuration'
import { assetReferenceTagRegex, ASSET_REFERENCE_TAG_PATTERN } from '../../shared/assetReferenceName'

type VideoPromptShot = {
  shot_id: string
  duration_seconds: number
  audible_speaker: string
}

export type { VideoPromptUnit } from '../../../electron/kanban/videoPromptPackage'

export type DirectorStagingAsset = {
  assetId: string
  referenceTag: string
  sourceReferenceTags: string[]
  title: string
  prompt: string
  params?: Record<string, unknown>
}

export type FinalVideoPromptsPayload = {
  schema: 'final-video-prompts/v2' | 'final-video-prompts/v3'
  script_title: string
  first_actor: string
  target_duration_seconds?: number
  delivery_warnings?: string[]
  shots: VideoPromptShot[]
  variants: Record<PromptVariantKey, VideoPromptUnit[]>
  staging_assets: DirectorStagingAsset[]
  generation_plan?: GenerationPlan
}

export type DirectorPromptCanvasDelivery = {
  createdNodes: number
  updatedNodes: number
  skippedNodes: number
  connectedEdges: number
}

export type DirectorPromptMarkdownDelivery = Pick<
  DirectorPromptCanvasDelivery,
  'createdNodes' | 'updatedNodes' | 'skippedNodes'
>

export function isProgramFinalActivity(event: { fromRoleId: string; taskBody?: string; status?: string }): boolean {
  return event.status === 'done' && event.fromRoleId === 'oxlyc-program-assembly'
    && /(?:^|\n)stage:\s*final_synthesis\s*(?:\n|$)/.test(event.taskBody || '')
    && /(?:^|\n)execution_mode:\s*program_assembly\/v1\s*(?:\n|$)/.test(event.taskBody || '')
}

/** Accept only the strict director result contract; ordinary role chat never mutates the canvas. */
export function parseFinalVideoPromptsPayload(text: string): FinalVideoPromptsPayload | null {
  for (const value of parseEmbeddedJson(text)) {
    if (!isJsonRecord(value) || value.schema !== 'final-video-prompts/v3') continue;
    const payload = parseFinalVideoPromptPackage(JSON.stringify(value), [], 'canvas-delivery');
    if (payload) return payload;
  }
  return null;
}

/** A completed task still has to use the sole current contract before delivery. */
export function parseAcceptedProgramFinalPayload(text: string): FinalVideoPromptsPayload | null {
  return parseFinalVideoPromptsPayload(text)
}

function connectMissing(sourceId: string, targetId: string, mode: GenerationCanvasEdgeMode): boolean {
  const store = useGenerationCanvasStore.getState()
  if (store.edges.some((edge) => edge.source === sourceId && edge.target === targetId && edge.mode === mode)) return false
  store.connectNodes(sourceId, targetId, mode)
  return useGenerationCanvasStore.getState().edges.some(
    (edge) => edge.source === sourceId && edge.target === targetId && edge.mode === mode,
  )
}

const STABLE_REFERENCE_TAG = assetReferenceTagRegex()
const EXACT_STABLE_REFERENCE_TAG = ASSET_REFERENCE_TAG_PATTERN

function stableReferenceTags(prompt: string): string[] {
  const section = parseSwsPromptLayout(prompt)?.references.body
  return [...new Set(section?.match(STABLE_REFERENCE_TAG) ?? [])]
}

/** Bind director-owned staging nodes to their tagged source frames; safe to rerun. */
export function reconcileDirectorStagingReferences(): number {
  let connected = 0
  let store = useGenerationCanvasStore.getState()
  const targets = store.nodes.filter((node) => node.kind === 'image' && node.meta?.assetType === 'staging')
  for (const target of targets) {
    const tags = Array.isArray(target.meta?.assetSourceReferenceTags)
      ? (target.meta.assetSourceReferenceTags as unknown[]).filter(
        (tag): tag is string => typeof tag === 'string' && EXACT_STABLE_REFERENCE_TAG.test(tag),
      )
      : []
    const bindings: Array<{ tag: string; assetId: string }> = []
    for (const tag of tags) {
      store = useGenerationCanvasStore.getState()
      const { source, pinned } = directorReferenceSource(target, tag, store.nodes, 'assetSourceReferenceBindings')
      if (!source) {
        if (pinned) bindings.push(pinned)
        continue
      }
      if (connectMissing(source.id, target.id, 'reference')) connected += 1
      bindings.push({ tag, assetId: directorAssetId(source) })
    }
    if (JSON.stringify(target.meta?.assetSourceReferenceBindings ?? []) !== JSON.stringify(bindings)) {
      useGenerationCanvasStore.getState().updateNode(target.id, {
        meta: { ...(target.meta || {}), assetSourceReferenceBindings: bindings },
      })
    }
  }
  return connected
}

/** Bind logical director tags to real canvas assets; safe to rerun when art arrives later. */
export function reconcileDirectorPromptReferences(identity?: { deliveryKey: string; rootTaskId: string }): number {
  let connected = 0
  let store = useGenerationCanvasStore.getState()
  const textNode = store.nodes.find((node) => node.kind === 'text')
  const sceneMatch = textNode?.title?.match(/(?:第\s*)?(\d+[-_]\d+)/)
  const sceneLabel = sceneMatch ? sceneMatch[1] : '1-1'
  const targets = store.nodes.filter((node) => node.kind === 'video' && Array.isArray(node.meta?.directorReferenceTags))
  const project = useProjectCanvasStore.getState()
  let voices: ReturnType<typeof buildProjectReferenceCandidates> | undefined
  let pending: ReturnType<typeof pendingCanvasReferenceNames> | undefined
  const importedVoices = new Map<string, string>()
  for (let index = 0; index < targets.length; index++) {
    let target = targets[index]
    if (identity?.rootTaskId && String(target.meta?.directorPromptUnitKey ?? '').startsWith(`${identity.deliveryKey}:`)
      && target.meta?.directorPromptRootTaskId !== identity.rootTaskId) {
      store.updateNode(target.id, { meta: { ...target.meta, directorPromptRootTaskId: identity.rootTaskId } })
      target = useGenerationCanvasStore.getState().nodes.find(node => node.id === target.id) ?? target
    }
    // A late art handoff can supply explicit cut IDs even when the director had
    // only text settings. Append real references only to an untouched idle prompt.
    const layout = parseSwsPromptLayout(target.prompt || '')
    if (target.meta?.directorPromptRootTaskId && canRefreshDelivery(target) && layout) {
      const shotIds = Array.isArray(target.meta.directorPromptShotIds) ? target.meta.directorPromptShotIds : []
      const tags = Array.isArray(target.meta.directorReferenceTags) ? target.meta.directorReferenceTags : []
      const linkedAssets = useGenerationCanvasStore.getState().nodes.filter(source => source.kind === 'image'
        && source.meta?.assetSourceRootTaskId === target.meta?.directorPromptRootTaskId
        && Array.isArray(source.meta?.assetSourceCutIds) && source.meta.assetSourceCutIds.some(id => shotIds.includes(id))
        && typeof source.meta?.referenceTag === 'string' && EXACT_STABLE_REFERENCE_TAG.test(source.meta.referenceTag))
      const missing = linkedAssets.filter(source => !tags.includes(source.meta!.referenceTag)
        && useGenerationCanvasStore.getState().nodes.filter(node => node.kind === 'image'
          && (node.meta?.referenceTag === source.meta!.referenceTag || node.meta?.assetId === source.meta!.assetId)).length === 1)
      if (missing.length) {
        const at = layout.references.end
        const additions = missing.map(source => `- ${source.meta!.referenceTag}：${source.title}。`).join('\n')
        const currentPrompt = target.prompt || ''
        const prompt = `${currentPrompt.slice(0, at).trimEnd()}\n${additions}\n\n${currentPrompt.slice(at)}`
        store.updateNode(target.id, { prompt, meta: { ...target.meta,
          directorReferenceTags: [...tags, ...missing.map(source => source.meta!.referenceTag)], ...deliverySourceMeta(prompt) } })
        target = useGenerationCanvasStore.getState().nodes.find(node => node.id === target.id) ?? target
      }
    }
    if (target.title?.startsWith('U30-') || target.title?.startsWith('U15-')) {
      const dur = Math.round(Number(target.meta?.duration || 10))
      const nodeNumber = String(index + 1).padStart(2, '0')
      const nodeTitle = `第 ${sceneLabel} 场 · 视频 ${nodeNumber} (${dur}秒)`
      useGenerationCanvasStore.getState().updateNode(target.id, { title: nodeTitle })
    }
    const tags = (target.meta?.directorReferenceTags as unknown[])
      .filter((tag): tag is string => typeof tag === 'string' && tag.startsWith('@'))
    for (const tag of tags) {
      store = useGenerationCanvasStore.getState()
      const { source } = directorReferenceSource(target, tag, store.nodes)
      if (!source) continue
      const assetType = source.meta?.assetType
      const mode: GenerationCanvasEdgeMode = assetType === 'character'
        ? 'character_ref'
        : assetType === 'scene'
          ? 'style_ref'
          : 'reference'
      if (connectMissing(source.id, target.id, mode)) connected += 1
    }
    store = useGenerationCanvasStore.getState()
    const materialized = materializeDirectorReferenceMentions(
      store.nodes.find((node) => node.id === target.id) ?? target,
      store.nodes,
      store.edges,
    )
    if (target.prompt !== materialized.prompt
      || JSON.stringify(target.meta?.directorReferenceBindings ?? []) !== JSON.stringify(materialized.bindings)) {
      useGenerationCanvasStore.getState().updateNode(target.id, {
        prompt: materialized.prompt,
        meta: { ...(target.meta || {}), directorReferenceBindings: materialized.bindings },
      })
    }
    const latest = useGenerationCanvasStore.getState()
    const currentTarget = latest.nodes.find((node) => node.id === target.id)
    if (!currentTarget?.prompt?.includes('@') || !/音色|参考音|配音/u.test(currentTarget.prompt)) continue
    voices ??= buildProjectReferenceCandidates({ projectId: project.projectId, activeCanvasId: project.activeCanvasId, canvases: project.canvases,
      currentNodes: latest.nodes, targetNodeId: '' }).filter(candidate => candidate.assetKind === 'audio')
    pending ??= pendingCanvasReferenceNames(latest.nodes)
    const intents = findMagicReferenceIntents(currentTarget.prompt, voices, [], currentTarget.meta?.videoAssetBindings,
      undefined, project.projectId, currentTarget.kind, { names: pending, targetId: currentTarget.id })
    const replacements: Array<{ occurrence: MagicReferenceOccurrence; marker: string }> = []
    for (const intent of intents) {
      const voice = intent.key.startsWith('voice:') && uniqueLocalReference(intent)
      if (!voice) continue
      let sourceId = voice.currentCanvas ? voice.nodeId : importedVoices.get(voice.key)
      if (!sourceId) {
        const audio = referenceAssetNode(voice, currentTarget, useGenerationCanvasStore.getState().nodes)
        latest.restoreGraph([audio], [])
        importedVoices.set(voice.key, audio.id)
        sourceId = audio.id
      }
      if (connectMissing(sourceId, currentTarget.id, 'reference')) connected++
      for (const occurrence of intent.occurrences) replacements.push({ occurrence, marker: magicReferenceReplacement(intent, voice) })
    }
    if (replacements.length) latest.updateNode(currentTarget.id, {
      prompt: replaceMagicReferenceOccurrences(currentTarget.prompt, replacements),
    })
  }
  return connected
}

/** Add the selected disk-equivalent Markdown document as an editable canvas document. */
export function deliverDirectorPromptMarkdownToCanvas(
  payload: FinalVideoPromptsPayload,
  options: { deliveryKey: string; taskTitle?: string; existingOnly?: boolean },
): DirectorPromptMarkdownDelivery {
  let createdNodes = 0
  let updatedNodes = 0
  let skippedNodes = 0
  const deliveryKey = options.deliveryKey.trim()
  if (!deliveryKey) return { createdNodes, updatedNodes, skippedNodes }

  const selected = selectedPromptVariant(payload)
  if (!selected) return { createdNodes, updatedNodes, skippedNodes }
  for (const variant of [selected.key]) {
    const store = useGenerationCanvasStore.getState()
    const markdownKey = `${deliveryKey}:${variant}`
    const markdown = videoPromptVariantMarkdown(payload, variant)
    const candidates = store.nodes.filter((node) => node.meta?.directorPromptMarkdownKey === markdownKey)
    const existing = candidates.at(-1)
    if (existing?.meta?.directorPromptSourceHash === deliveryFingerprint(markdown)) {
      skippedNodes += 1
      continue
    }
    if (options.existingOnly && (!existing || !canRefreshDelivery(existing))) {
      skippedNodes += 1
      continue
    }
    const filenameLabel = promptVariantLabel(variant)
    const fileName = finalPromptArtifactFileName({
      taskId: deliveryKey,
      taskTitle: options.taskTitle || payload.script_title || '导演最终提示词',
      filenameLabel,
    })
    if (existing && canRefreshDelivery(existing)) {
      const patch = linkedMarkdownNodePatch(existing, markdown, { fileName })
      store.updateNode(existing.id, { ...patch, meta: { ...patch.meta, ...deliverySourceMeta(markdown, patch.contentJson) } })
      updatedNodes += 1
      continue
    }
    // Edited/legacy documents remain intact. A visible revision carries the new
    // source instead of silently hiding it behind an existing delivery key.
    const node = store.addNode({
      kind: 'text',
      title: fileName.replace(/\.md$/i, '') + (existing ? ' · 修订版' : ''),
      prompt: markdown,
      categoryId: 'shots',
      select: false,
      meta: {
        source: 'director-prompt-markdown',
        fileName,
        directorPromptMarkdownKey: markdownKey,
        directorPromptVariant: variant,
      },
    })
    const patch = linkedMarkdownNodePatch(node, markdown, { fileName })
    store.updateNode(node.id, { ...patch, meta: { ...patch.meta, ...deliverySourceMeta(markdown, patch.contentJson) } })
    createdNodes += 1
  }
  if (createdNodes + updatedNodes > 0) useGenerationCanvasStore.getState().commitPersistedChange()
  return { createdNodes, updatedNodes, skippedNodes }
}

/** Deterministic local delivery of the director's video prompt package. */
export function deliverDirectorPromptToCanvas(
  payload: FinalVideoPromptsPayload,
  options: { deliveryKey: string; taskTitle?: string; reveal?: boolean; rootTaskId?: string; existingOnly?: boolean },
): DirectorPromptCanvasDelivery {
  let connectedEdges = 0
  const deliveryKey = options.deliveryKey.trim()
  const selected = selectedPromptVariant(payload)
  if (!deliveryKey || !selected) return { createdNodes: 0, updatedNodes: 0, skippedNodes: 0, connectedEdges }
  const markdown = deliverDirectorPromptMarkdownToCanvas(payload, options)
  let createdNodes = markdown.createdNodes
  let updatedNodes = markdown.updatedNodes
  let skippedNodes = markdown.skippedNodes

  for (const asset of payload.staging_assets) {
    const store = useGenerationCanvasStore.getState()
    const existing = store.nodes.find((node) => node.meta?.assetId === asset.assetId)
    const meta = {
      ...(existing?.meta || {}),
      ...(asset.params || {}),
      aspect_ratio: asset.params?.aspect_ratio ?? '16:9',
      assetId: asset.assetId,
      referenceTag: asset.referenceTag,
      assetSourceReferenceTags: asset.sourceReferenceTags,
      assetType: 'staging',
      directorStagingDeliveryKey: deliveryKey,
    }
    if (!existing) {
      if (options.existingOnly) { skippedNodes += 1; continue }
      store.addNode({ kind: 'image', title: asset.title, prompt: asset.prompt, meta, categoryId: 'shots', select: false })
      createdNodes += 1
    } else if (!existing.prompt?.trim()) {
      store.updateNode(existing.id, { prompt: asset.prompt, meta })
      updatedNodes += 1
    } else if (JSON.stringify(existing.meta || {}) !== JSON.stringify(meta)) {
      store.updateNode(existing.id, { meta })
      updatedNodes += 1
    } else {
      skippedNodes += 1
    }
  }

  connectedEdges += reconcileDirectorStagingReferences()

  const canvasVariant = selected.key
  const units = payload.variants[canvasVariant]
  for (let index = 0; index < units.length; index++) {
    const unit = units[index]
    const store = useGenerationCanvasStore.getState()
    const unitKey = `${deliveryKey}:${canvasVariant}:${unit.unit_id}`
    const node = store.nodes.find((candidate) => candidate.meta?.directorPromptUnitKey === unitKey)
    if (!node && options.existingOnly) { skippedNodes += 1; continue }
    if (node && !canRefreshDelivery(node) && (node.prompt?.trim() || node.locked ||
      (node.status && node.status !== 'idle') || node.result || node.history?.length || node.runs?.length)) {
      const changed = node.meta?.directorPromptSourceHash !== deliveryFingerprint(unit.prompt)
      if (changed && node.meta?.directorPromptLatestSourceHash !== deliveryFingerprint(unit.prompt)) {
        store.updateNode(node.id, { meta: { ...node.meta, directorPromptUpdateAvailable: true,
          directorPromptLatestSourceHash: deliveryFingerprint(unit.prompt) } })
        updatedNodes += 1
      } else skippedNodes += 1
      continue
    }
    const effectivePrompt = unit.prompt
    const tags = stableReferenceTags(effectivePrompt)
    const isMachineUnitId = /^U\d+-[a-f0-9]+/i.test(unit.unit_id)
    const sceneMatch = (options.taskTitle || '').match(/(?:第\s*)?(\d+[-_]\d+)/)
      || (payload.script_title || '').match(/(?:第\s*)?(\d+[-_]\d+)/)
    const sceneLabel = sceneMatch ? sceneMatch[1] : (payload.script_title?.trim() || '')
    const nodeNumber = String(index + 1).padStart(2, '0')
    const durationSec = Math.round(unit.duration_seconds)
    const nodeTitle = (isMachineUnitId || sceneLabel)
      ? `第 ${sceneLabel || '1'} 场 · 视频 ${nodeNumber} (${durationSec}秒)`
      : (payload.script_title || unit.unit_id)
    const meta = {
      ...(node?.meta || {}),
      duration: unit.duration_seconds,
      directorPromptTargetDurationSeconds: selected.targetDurationSeconds,
      directorPromptDeliveryWarnings: payload.delivery_warnings ?? [],
      directorPromptUnitKey: unitKey,
      directorPromptVariant: canvasVariant,
      directorPromptShotIds: unit.shot_ids,
      ...(options.rootTaskId ? { directorPromptRootTaskId: options.rootTaskId } : {}),
      directorReferenceTags: tags,
      ...deliverySourceMeta(unit.prompt),
    }
    if (!node) {
      store.addNode({
        kind: 'video',
        title: nodeTitle,
        prompt: unit.prompt,
        meta,
        categoryId: 'shots',
        select: false,
      })
      createdNodes += 1
    } else if (/^U\d+-/.test(node.title || '') || node.prompt !== unit.prompt) {
      store.updateNode(node.id, {
        title: /^U\d+-/.test(node.title || '') ? nodeTitle : node.title,
        prompt: unit.prompt,
        meta,
      })
      updatedNodes += 1
    } else if (JSON.stringify(node.meta || {}) !== JSON.stringify(meta)) {
      store.updateNode(node.id, { meta })
      updatedNodes += 1
    } else {
      skippedNodes += 1
    }

  }

  connectedEdges += reconcileDirectorPromptReferences()

  useGenerationCanvasStore.getState().commitPersistedChange()
  if (options.reveal !== false && createdNodes + updatedNodes + connectedEdges > 0) {
    const workbench = useWorkbenchStore.getState()
    workbench.setActiveCategoryId('shots')
    workbench.setWorkspaceMode('generation')
    workbench.requestCanvasFit()
  }
  return { createdNodes, updatedNodes, skippedNodes, connectedEdges }
}

/** A manual revision belongs to the canvas that received the unit, regardless of the visible tab. */
export function directorPromptTargets(key: string) {
  const project = useProjectCanvasStore.getState()
  return project.canvases.flatMap(canvas => {
    const nodes = canvas.id === project.activeCanvasId ? useGenerationCanvasStore.getState().nodes : canvas.snapshot.nodes
    return nodes.filter(n => n?.meta?.directorPromptUnitKey === key).map(() => canvas.id)
  })
}

/** Push one archived/edited prompt and reconcile its tagged image references in the same operation. */
export function pushDirectorPromptUnitToCanvas(input: {
  taskId: string
  scriptTitle: string
  variant: PromptVariantKey
  unit: VideoPromptUnit
  prompt: string
}): DirectorPromptCanvasDelivery {
  const store = useGenerationCanvasStore.getState()
  const unitKey = `${input.taskId}:${input.variant}:${input.unit.unit_id}`
  const existing = store.nodes.find((node) => node.meta?.directorPromptUnitKey === unitKey)
  const targets = directorPromptTargets(unitKey)
  if (targets.length > 1 || (targets.length === 1 && !existing) || (existing && !canRefreshDelivery(existing))) {
    return { createdNodes: 0, updatedNodes: 0, skippedNodes: 1, connectedEdges: 0 }
  }
  const tags = stableReferenceTags(input.prompt)
  const meta = {
    ...(existing?.meta || {}),
    duration: input.unit.duration_seconds,
    directorPromptUnitKey: unitKey,
    directorPromptVariant: input.variant,
    directorPromptShotIds: input.unit.shot_ids,
    directorReferenceTags: tags,
    ...deliverySourceMeta(input.prompt),
  }
  let createdNodes = 0
  let updatedNodes = 0
  const skippedNodes = 0
  if (!existing) {
    store.addNode({
      kind: 'video', title: input.scriptTitle || input.unit.unit_id,
      prompt: input.prompt, meta, categoryId: 'shots', select: false,
    })
    createdNodes = 1
  } else if (existing.prompt !== input.prompt || JSON.stringify(existing.meta || {}) !== JSON.stringify(meta)) {
    store.updateNode(existing.id, { prompt: input.prompt, meta })
    updatedNodes = 1
  }
  const connectedEdges = reconcileDirectorPromptReferences()
  useGenerationCanvasStore.getState().commitPersistedChange()
  const workbench = useWorkbenchStore.getState()
  workbench.setActiveCategoryId('shots')
  workbench.setWorkspaceMode('generation')
  workbench.requestCanvasFit()
  return { createdNodes, updatedNodes, skippedNodes, connectedEdges }
}
