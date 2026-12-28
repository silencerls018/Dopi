import type { ModelOption } from '../../../config/models'
import { isDoubaoMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isImageLikeGenerationNodeKind, isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { resolveModeForConnectedReferences } from '../agent/referenceEdgeCapability'
import {
  aspectControlChoice,
  buildModelControls,
  defaultPatchForControls,
  initialPatchForControls,
  isAspectControl,
  modelAspectRatioPatch,
  nodeSelectedModelAddress,
  removePreviousControlParams,
  videoAspectDefaultPatch,
  VIDEO_DURATION_KEYS,
  VIDEO_RESOLUTION_KEYS,
  type DynamicModelControl,
} from './controls/parameterControlModel'
import { applyArchetypeModeSwitch, defaultArchetypeModeId, initialImageInputMode } from './controls/archetypeMeta'
import { resolveArchetypeForOption, resolveRenderedControls } from './nodeModelArchetype'
import { ASPECT_RATIO_KEYS, collectInputAspectRatios, normalizeAspectRatioToWH, preferredVideoAspect } from './aspectRatio'
import { applyCharacterTurnaroundDefaults } from '../fixation/characterTurnaroundSettings'
import { crewVideoPromptDuration } from '../../../../electron/kanban/swsPromptLayout'
import { markdownDurationSetting, videoSecondsValue } from './markdownVideoSettings'
import { parameterGroup } from './groupedParameterModel'
import { applyVideoDurationFromTitle } from './videoDurationFromTitle'
import { transferVideoSettings, type VideoAdjustment } from './videoSettingTransfer'

export type BuildNodeModelChangePatchInput = {
  node: GenerationCanvasNode
  nodes: readonly GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
  modelOptions: readonly ModelOption[]
  value: string
  vendor?: string
}

function userAspectRatio(meta: Record<string, unknown>, controls: readonly DynamicModelControl[]) {
  if (meta.aspect_ratio_user_set !== true) {
    // Older Codex nodes had an empty prompt preference by default and no explicit-choice flag.
    return normalizeAspectRatioToWH(meta.pendingAspectRatio) ?? normalizeAspectRatioToWH(meta.codex_prompt_aspect_ratio)
  }
  for (const control of controls) {
    const choice = aspectControlChoice(control, meta[control.key])
    if (choice) return choice
  }
  // A disconnected provider's controls may no longer be available in the catalog.
  for (const key of ASPECT_RATIO_KEYS) {
    const choice = normalizeAspectRatioToWH(meta[key])
    if (choice) return choice
  }
  return null
}

// Callers that only need a node patch must never persist UI notifications.
export function buildNodeModelChangePatch(input: BuildNodeModelChangePatchInput) {
  return { meta: buildNodeModelChange(input).meta }
}

export type ModelChange = { meta: Record<string, unknown>; adjustments: VideoAdjustment[] }

/** Single source of truth for both the per-node picker and bulk model changes. */
export function buildNodeModelChange({
  node,
  nodes,
  edges,
  modelOptions,
  value,
  vendor,
}: BuildNodeModelChangePatchInput): ModelChange {
  const currentMeta = node.meta || {}
  const currentAddress = nodeSelectedModelAddress(currentMeta)
  const currentOption = findModelOptionByIdentifier(
    modelOptions,
    currentAddress.modelKey,
    currentAddress.vendorKey,
  )
  const nextOption = findModelOptionByIdentifier(modelOptions, value, vendor)
  const isImageLike = isImageLikeGenerationNodeKind(node.kind)
  const isVideoLike = isVideoLikeGenerationNodeKind(node.kind)
  const previousControls = resolveRenderedControls(currentOption, currentMeta, isImageLike, isVideoLike)
  const preferred = (isImageLike || isVideoLike) && !currentMeta.pendingCharacterTurnaroundDefaults
    ? userAspectRatio(currentMeta, previousControls) : null
  const carried = removePreviousControlParams(currentMeta, previousControls)
  if (isVideoLike && currentAddress.modelKey) {
    // A disconnected vendor may no longer supply the old controls or all of their aliases.
    for (const key of [...VIDEO_DURATION_KEYS, ...VIDEO_RESOLUTION_KEYS]) delete carried[key]
    if (!previousControls.length && typeof carried.quality === 'string' && /^\d+\s*[pk]$/i.test(carried.quality)) delete carried.quality
  }
  // A manual selection also supersedes a pending choice from a cold catalog.
  delete carried.pendingGenerationChoice
  if (currentMeta.modelVendor === 'elevenlabs' && (currentMeta.modelKey !== nextOption?.modelKey || nextOption?.vendor !== 'elevenlabs')) {
    delete carried.finetune_id
    delete carried.finetune_strength
    delete carried.music_finetune_name
    delete carried.archetype
  }
  if (preferred) {
    delete carried.pendingAspectRatio
    for (const key of ASPECT_RATIO_KEYS) {
      if (normalizeAspectRatioToWH(carried[key]) || key === 'aspect_ratio') delete carried[key]
    }
  }
  const controls = buildModelControls(nextOption?.meta, isImageLike, isVideoLike)
  // With a saved choice, only the final active mode should supply ratio values.
  // Clearing aliases afterwards can also erase a separate size=2K resolution.
  const initialControls = preferred ? controls.filter(control => !isAspectControl(control)) : controls
  // Fill gaps in a draft. When switching, start from the target defaults and
  // transfer compatible video parameters after the final mode is known.
  const defaultPatch = !currentAddress.modelKey
    ? initialPatchForControls(initialControls, carried)
    : defaultPatchForControls(initialControls)
  const nextArchetype = resolveArchetypeForOption(nextOption)
  const videoDefault = isVideoLike ? preferredVideoAspect(collectInputAspectRatios(node.id, edges, nodes)) : null
  const aspectPatch = videoDefault && !preferred ? videoAspectDefaultPatch(controls, videoDefault) : {}

  let nextMeta: Record<string, unknown> = {
    ...carried,
    modelKey: nextOption?.modelKey || nextOption?.value || value || null,
    modelAlias: nextOption?.modelAlias || nextOption?.value || value || null,
    modelVendor: nextOption?.vendor || null,
    vendor: nextOption?.vendor || null,
    modelLabel: nextOption?.label || value || null,
    libtvSchema: (nextOption?.meta as Record<string, unknown> | undefined)?.libtvSchema,
    updreamModel: (nextOption?.meta as Record<string, unknown> | undefined)?.updreamModel,
    sixhomeModel: (nextOption?.meta as Record<string, unknown> | undefined)?.sixhomeModel,
    oiioiiModel: (nextOption?.meta as Record<string, unknown> | undefined)?.oiioiiModel,
    tapnowModel: (nextOption?.meta as Record<string, unknown> | undefined)?.tapnowModel,
    creativeModel: (nextOption?.meta as Record<string, unknown> | undefined)?.creativeModel,
    mediaCliModel: (nextOption?.meta as Record<string, unknown> | undefined)?.mediaCliModel,
    runninghubSchema: (nextOption?.meta as Record<string, unknown> | undefined)?.runninghubSchema,
    elevenLabs: (nextOption?.meta as Record<string, unknown> | undefined)?.elevenLabs,
    nativeMedia: (nextOption?.meta as Record<string, unknown> | undefined)?.nativeMedia,
    ...defaultPatch,
    ...aspectPatch,
    ...(isVideoLike
      ? { videoModel: nextOption?.value || value || null, videoModelVendor: nextOption?.vendor || null }
      : { imageModel: nextOption?.value || value || null, imageModelVendor: nextOption?.vendor || null }),
  }

  if (!nextArchetype) {
    delete nextMeta.archetype
  } else {
    // A removed or locked source model may no longer expose its previous controls.
    if (isDoubaoMediaVendor(nextOption?.vendor) && !controls.some(control => control.key === 'native_background')) {
      delete nextMeta.native_background
    }
    const linkedMode = currentMeta.linkedImageAspectRatio && !currentAddress.modelKey && edges.some(edge => edge.target === node.id)
      ? initialImageInputMode(nextArchetype) : undefined
    if (linkedMode) {
      nextMeta = applyArchetypeModeSwitch(nextMeta, nextArchetype, linkedMode.id)
    } else if (isVideoLike || nextOption?.vendor === 'tapnow' || isDoubaoMediaVendor(nextOption?.vendor)) {
      nextMeta = applyArchetypeModeSwitch(nextMeta, nextArchetype, defaultArchetypeModeId(nextArchetype))
    }
    const promotedModeId = resolveModeForConnectedReferences(
      { ...node, meta: nextMeta },
      nodes as GenerationCanvasNode[],
      edges as GenerationCanvasEdge[],
    )
    if (promotedModeId) nextMeta = applyArchetypeModeSwitch(nextMeta, nextArchetype, promotedModeId)
  }

  const scripted = isVideoLike ? crewVideoPromptDuration(currentMeta, node.prompt ?? '') : undefined
  if (isVideoLike && currentAddress.modelKey && nextOption && videoDefault) {
    return transferVideoSettings({
      node, previousControls, nextMeta, option: nextOption, preferred, orientation: videoDefault, scriptedSeconds: scripted,
    })
  }

  // The actual ratio control can change with references, mode or vendor. Resolve it last.
  if (preferred) {
    const rendered = resolveRenderedControls(nextOption, nextMeta, isImageLike, isVideoLike)
    const patch = modelAspectRatioPatch(rendered, preferred)
    if (Object.keys(patch).length) {
      Object.assign(nextMeta, patch, { aspect_ratio_user_set: true })
    } else {
      delete nextMeta.aspect_ratio_user_set
      if (preferred !== 'auto') nextMeta.pendingAspectRatio = preferred
      const active = rendered.filter(isAspectControl)
      Object.assign(nextMeta, defaultPatchForControls(active))
      if (videoDefault) Object.assign(nextMeta, videoAspectDefaultPatch(active, videoDefault))
    }
  }

  if (scripted !== undefined) {
    const previousDuration = previousControls.find(control => parameterGroup(control) === 'duration')
    const previousValue = previousDuration ? currentMeta[previousDuration.key] : undefined
    const requested = videoSecondsValue(previousValue ?? currentMeta.duration) ?? scripted
    const rendered = resolveRenderedControls(nextOption, nextMeta, false, true)
    const duration = markdownDurationSetting(rendered, requested)
    if (duration?.seconds === requested) Object.assign(nextMeta, duration.patch)
  }
  return { meta: applyCharacterTurnaroundDefaults(applyVideoDurationFromTitle(node, nextMeta, nextOption), nextOption), adjustments: [] }
}

/** Variants share a model row. Compare their effective controls without resetting the current input mode. */
export function videoVariantChange(
  node: GenerationCanvasNode, nextMeta: Record<string, unknown>, option: ModelOption | null,
  orientation: '16:9' | '9:16',
): ModelChange {
  if (!option || !isVideoLikeGenerationNodeKind(node.kind)) return { meta: nextMeta, adjustments: [] }
  const previousControls = resolveRenderedControls(option, node.meta || {}, false, true)
  const preferred = userAspectRatio(node.meta || {}, previousControls)
  return transferVideoSettings({ node, previousControls, nextMeta, option, preferred, orientation })
}
