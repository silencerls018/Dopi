// NodeParameterControls 的模型自动选择与 metadata 同步。
// LibTV schema 与 archetype 必须同笔写入，避免自动参考模式对账时互相覆盖。
import React from 'react'
import { isNativeMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import { useModelFavorites } from '../../common/modelFavorites'
import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../../config/models'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildModelControls, initialPatchForControls, nodeSelectedModelAddress, readMeta } from './controls/parameterControlModel'
import {
  applyArchetypeModeSwitch,
  ensureArchetypeNodeMeta,
  resolveArchetypeForModel,
} from './controls/archetypeMeta'
import { resolveModeForConnectedReferences } from '../agent/referenceEdgeCapability'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { remapArchetypeMode } from '../runner/usableVendorModel'
import { showInfoToast } from '../../../utils/showInfoToast'
import { chooseDefaultModelOption, normalizeVariantForCatalog, resolveArchetypeForOption } from './nodeModelArchetype'
import { sixhomeLegacyModelPatch } from '../../../config/modelArchetypes/sixhome'
import { buildAutomaticComposerModelPatch, hasLegacyTurnaroundDefault, needsAutomaticComposerModel } from './composerModelSelection'
import { applyVideoDurationFromTitle } from './videoDurationFromTitle'

type UseNodeModelAutoSelectArgs = {
  node: GenerationCanvasNode
  meta: Record<string, unknown>
  modelOptions: readonly ModelOption[]
  selectedModelValue: string
  selectedModelOption: ModelOption | null
  archetype: ReturnType<typeof resolveArchetypeForOption>
  isGenerationNode: boolean
  isImageLike: boolean
  isVideoLike: boolean
  updateNode: (nodeId: string, patch: Partial<GenerationCanvasNode>) => void
}

export function useNodeModelAutoSelect({
  node,
  meta,
  modelOptions,
  selectedModelValue,
  selectedModelOption,
  archetype,
  isGenerationNode,
  isImageLike,
  isVideoLike,
  updateNode,
}: UseNodeModelAutoSelectArgs): void {
  const { t } = useTranslation()
  const favorites = useModelFavorites()
  React.useLayoutEffect(() => {
    if (!isGenerationNode) return
    if (!needsAutomaticComposerModel(meta)) return
    if (hasLegacyTurnaroundDefault(meta) || meta.pendingCharacterTurnaroundDefaults === true || meta.pendingGenerationChoice
      || meta.aspect_ratio_user_set === true || meta.pendingAspectRatio || meta.linkedImageAspectRatio) {
      const state = useGenerationCanvasStore.getState()
      const latest = state.nodes.find(candidate => candidate.id === node.id)
      if (latest && selectedModelOption && needsAutomaticComposerModel(latest.meta || {})) {
        state.updateNode(node.id, buildAutomaticComposerModelPatch(latest, selectedModelOption, modelOptions, state.nodes, state.edges), { undo: false })
      }
      return
    }
    const firstOption = chooseDefaultModelOption(modelOptions, isImageLike, isVideoLike, favorites)
    if (!firstOption?.value) return
    const defaultPatch = initialPatchForControls(buildModelControls(firstOption.meta, isImageLike, isVideoLike), node.meta || {})
    updateNode(node.id, {
      meta: applyVideoDurationFromTitle({ kind: node.kind, title: node.title }, {
        ...(node.meta || {}),
        modelKey: firstOption.modelKey || firstOption.value,
        modelAlias: firstOption.modelAlias || firstOption.value,
        modelVendor: firstOption.vendor || null,
        vendor: firstOption.vendor || null,
        modelLabel: firstOption.label,
        libtvSchema: (firstOption.meta as Record<string, unknown> | undefined)?.libtvSchema,
        updreamModel: (firstOption.meta as Record<string, unknown> | undefined)?.updreamModel,
        sixhomeModel: (firstOption.meta as Record<string, unknown> | undefined)?.sixhomeModel,
        oiioiiModel: (firstOption.meta as Record<string, unknown> | undefined)?.oiioiiModel,
        tapnowModel: (firstOption.meta as Record<string, unknown> | undefined)?.tapnowModel,
        creativeModel: (firstOption.meta as Record<string, unknown> | undefined)?.creativeModel,
        mediaCliModel: (firstOption.meta as Record<string, unknown> | undefined)?.mediaCliModel,
        runninghubSchema: (firstOption.meta as Record<string, unknown> | undefined)?.runninghubSchema,
        elevenLabs: (firstOption.meta as Record<string, unknown> | undefined)?.elevenLabs,
        nativeMedia: (firstOption.meta as Record<string, unknown> | undefined)?.nativeMedia,
        ...defaultPatch,
        ...(isVideoLike
          ? { videoModel: firstOption.value, videoModelVendor: firstOption.vendor || null }
          : { imageModel: firstOption.value, imageModelVendor: firstOption.vendor || null }),
      }, firstOption),
    })
  }, [favorites, isGenerationNode, isImageLike, isVideoLike, meta, modelOptions, node.id, node.kind, node.meta, node.title, selectedModelOption, updateNode])

  React.useEffect(() => {
    if (!isGenerationNode || !selectedModelOption) return
    // The layout effect has just committed the whole initial selection. A vendor
    // sync from this earlier render would replace the restored controls with defaults.
    if (needsAutomaticComposerModel(meta)) return
    const optionVendor = typeof selectedModelOption.vendor === 'string' ? selectedModelOption.vendor.trim() : ''
    const currentVendor =
      readMeta(meta, 'modelVendor') ||
      readMeta(meta, 'vendor') ||
      readMeta(meta, isVideoLike ? 'videoModelVendor' : 'imageModelVendor')
    if (!optionVendor || currentVendor === optionVendor) return
    updateNode(node.id, {
      meta: {
        ...(node.meta || {}),
        modelKey: selectedModelOption.modelKey || selectedModelOption.value,
        modelAlias: selectedModelOption.modelAlias || selectedModelOption.value,
        modelVendor: optionVendor,
        vendor: optionVendor,
        modelLabel: selectedModelOption.label,
        libtvSchema: (selectedModelOption.meta as Record<string, unknown> | undefined)?.libtvSchema,
        updreamModel: (selectedModelOption.meta as Record<string, unknown> | undefined)?.updreamModel,
        sixhomeModel: (selectedModelOption.meta as Record<string, unknown> | undefined)?.sixhomeModel,
        oiioiiModel: (selectedModelOption.meta as Record<string, unknown> | undefined)?.oiioiiModel,
        tapnowModel: (selectedModelOption.meta as Record<string, unknown> | undefined)?.tapnowModel,
        creativeModel: (selectedModelOption.meta as Record<string, unknown> | undefined)?.creativeModel,
        mediaCliModel: (selectedModelOption.meta as Record<string, unknown> | undefined)?.mediaCliModel,
        runninghubSchema: (selectedModelOption.meta as Record<string, unknown> | undefined)?.runninghubSchema,
        elevenLabs: (selectedModelOption.meta as Record<string, unknown> | undefined)?.elevenLabs,
        nativeMedia: (selectedModelOption.meta as Record<string, unknown> | undefined)?.nativeMedia,
        ...(isVideoLike
          ? { videoModel: selectedModelOption.value, videoModelVendor: optionVendor }
          : { imageModel: selectedModelOption.value, imageModelVendor: optionVendor }),
      },
    })
  }, [isGenerationNode, isVideoLike, meta, node.id, node.meta, selectedModelOption, updateNode])

  // ★变体合并迁移（2026-06-16，最大风险点）：旧项目 node.meta.modelKey 钉的是具体变体串
  // （如 doubao-seedance-2.0-fast），合并后 picker 只剩基础 modelKey。把旧变体 modelKey 归一成
  // 基础 modelKey + meta.archetype.variantId（保住「用户当初要 fast」），绝不让旧项目模型选择变空。
  // 必须**早于**下面的「供应商断开自愈」effect 跑——归一后 selectedModelValue 变成基础 modelKey、
  // 能在 picker 命中，自愈 effect 就不会误报「供应商已断开」toast。幂等：已归一 → no-op。
  // 据 selectedModelValue 解析档案（此时旧 modelKey 仍命中基础档案的 identifierPatterns）。
  React.useEffect(() => {
    if (!isGenerationNode || !selectedModelValue) return
    const sourceArchetype = resolveArchetypeForModel({
      modelKey: selectedModelValue,
      modelAlias: readMeta(meta, 'modelAlias'),
      vendorKey: readMeta(meta, 'modelVendor') || readMeta(meta, 'vendor'),
      meta,
    })
    if (!sourceArchetype?.variants?.length) return
    const patch = normalizeVariantForCatalog(node.meta || {}, sourceArchetype, modelOptions)
    if (!patch) return
    updateNode(node.id, {
      meta: {
        ...(node.meta || {}),
        ...patch,
        modelAlias: patch.modelKey,
        ...(isVideoLike ? { videoModel: patch.modelKey } : { imageModel: patch.modelKey }),
      },
    })
  }, [isGenerationNode, isVideoLike, meta, modelOptions, node.id, node.meta, selectedModelValue, updateNode])

  // 供应商断开后，节点钉死的旧模型已从下拉移除（selectedModelOption===null，但 selectedModelValue 仍在）。
  // 按 archetype 在当前可用 options 里找同款，自动改选并写回 meta —— 否则节点会卡在选不中的死供应商上，
  // 标签/参数全错。与运行时咽喉 resolveExecutableNodeFromCatalog 同策略（同 id 优先，family 兜底）。
  React.useEffect(() => {
    if (!isGenerationNode || !selectedModelValue || selectedModelOption) return
    if (hasLegacyTurnaroundDefault(meta)) return
    if (isNativeMediaVendor(readMeta(meta, 'modelVendor') || readMeta(meta, 'vendor'))) return
    // 6home 专属迁移：旧节点钉的是伪模型行 'sixhome'（13 个真实模型当时挂在档案变体轴上），
    // 现在每个模型都是独立 catalog 行 → 落到用户当初选的那一行。
    // **不能走下面的通用自愈**：那会按档案 id 找「第一个同档案的模型」= 默默换成列表第一个 = 丢用户选择。
    const sixhomePatch = sixhomeLegacyModelPatch(node.meta || {}, modelOptions)
    if (sixhomePatch) {
      updateNode(node.id, {
        meta: {
          ...(node.meta || {}),
          ...sixhomePatch,
          ...(isVideoLike
            ? { videoModel: sixhomePatch.modelKey, videoModelVendor: 'sixhome' }
            : { imageModel: sixhomePatch.modelKey, imageModelVendor: 'sixhome' }),
        },
      })
      return
    }
    const sourceArchetype = resolveArchetypeForModel({
      modelKey: selectedModelValue,
      modelAlias: readMeta(meta, 'modelAlias'),
      vendorKey: readMeta(meta, 'modelVendor') || readMeta(meta, 'vendor'),
      meta,
    })
    if (!sourceArchetype) return
    const target =
      modelOptions.find((option) => resolveArchetypeForOption(option)?.id === sourceArchetype.id) ||
      modelOptions.find((option) => resolveArchetypeForOption(option)?.family === sourceArchetype.family)
    const optionVendor = typeof target?.vendor === 'string' ? target.vendor.trim() : ''
    if (!target?.value || !optionVendor) return
    const targetArchetype = resolveArchetypeForOption(target)
    const remapped = targetArchetype
      ? remapArchetypeMode(
          sourceArchetype,
          (meta.archetype as { modeId?: string } | undefined)?.modeId,
          targetArchetype,
        )
      : null
    updateNode(node.id, {
      meta: {
        ...(node.meta || {}),
        modelKey: target.modelKey || target.value,
        modelAlias: target.modelAlias || target.value,
        modelVendor: optionVendor,
        vendor: optionVendor,
        modelLabel: target.label,
        libtvSchema: (target.meta as Record<string, unknown> | undefined)?.libtvSchema,
        updreamModel: (target.meta as Record<string, unknown> | undefined)?.updreamModel,
        sixhomeModel: (target.meta as Record<string, unknown> | undefined)?.sixhomeModel,
        oiioiiModel: (target.meta as Record<string, unknown> | undefined)?.oiioiiModel,
        tapnowModel: (target.meta as Record<string, unknown> | undefined)?.tapnowModel,
        creativeModel: (target.meta as Record<string, unknown> | undefined)?.creativeModel,
        mediaCliModel: (target.meta as Record<string, unknown> | undefined)?.mediaCliModel,
        runninghubSchema: (target.meta as Record<string, unknown> | undefined)?.runninghubSchema,
        elevenLabs: (target.meta as Record<string, unknown> | undefined)?.elevenLabs,
        nativeMedia: (target.meta as Record<string, unknown> | undefined)?.nativeMedia,
        ...(remapped ? { archetype: remapped } : {}),
        ...(isVideoLike
          ? { videoModel: target.value, videoModelVendor: optionVendor }
          : { imageModel: target.value, imageModelVendor: optionVendor }),
      },
    })
    showInfoToast(t('generationCommon.node.providerDisconnectedSwitched', { model: target.label }))
  }, [
    isGenerationNode,
    isVideoLike,
    meta,
    modelOptions,
    node.id,
    node.meta,
    selectedModelOption,
    selectedModelValue,
    t,
    updateNode,
  ])

  // 同步 schema 并初始化档案必须是同一笔 meta 更新：拆开后，第二个 effect 的旧渲染快照会
  // 擦掉第一个刚写入的 schema；有参考图时 store 又退回内置档案，反复交替直到 React #185。
  // 读取最新节点也使 composer 的多个参数区块重复挂载时幂等，不覆盖其它 effect 刚写的参数。
  // 初始化的同一笔写里对账活边参考（2026-07-28 群反馈）：「创建并连接」菜单 + 自动选模型不经
  // handleModelChange，默认 t2i 会把已连参考晾在门外——UI 停在「文生图」误导用户（提交端虽有
  // 咽喉 reconcile 兜底发送正确，但界面得当场说真话）。仅在初始化时刻对账，不做持续强制——
  // 用户之后手动切回文生图是他的选择，提交时才由咽喉按「挂着参考=要用参考」纠正。
  React.useEffect(() => {
    if (!isGenerationNode) return
    const state = useGenerationCanvasStore.getState()
    const latestNode = state.nodes.find((candidate) => candidate.id === node.id)
    if (!latestNode) return
    const latestMeta = latestNode.meta || {}
    const currentAddress = nodeSelectedModelAddress(latestMeta)
    const renderedAddress = nodeSelectedModelAddress(node.meta || {})
    // 默认选择/渠道迁移可能已换模型；等新快照再用对应的 schema/档案，不能把旧模型写回去。
    if (currentAddress.modelKey !== renderedAddress.modelKey || currentAddress.vendorKey !== renderedAddress.vendorKey) return
    const nativeMedia = isNativeMediaVendor(selectedModelOption?.vendor)
    const schemaKey = selectedModelOption?.vendor === 'sixhome' ? 'sixhomeModel'
      : selectedModelOption?.vendor === 'updream' ? 'updreamModel'
      : selectedModelOption?.vendor === 'tapnow' ? 'tapnowModel'
      : ['flova', 'seko', 'skywork'].includes(selectedModelOption?.vendor || '') ? 'creativeModel' : ['xiaoyunque', 'nadou'].includes(selectedModelOption?.vendor || '') ? 'mediaCliModel' : selectedModelOption?.vendor === 'oiioii' ? 'oiioiiModel' : selectedModelOption?.vendor === 'runninghub' ? 'runninghubSchema' : nativeMedia ? 'nativeMedia' : selectedModelOption?.vendor === 'elevenlabs' ? 'elevenLabs' : 'libtvSchema'
    const schema = (selectedModelOption?.meta as Record<string, unknown> | undefined)?.[schemaKey]
    const schemaChanged = (nativeMedia || ['libtv-live', 'elevenlabs', 'runninghub', 'oiioii', 'updream', 'sixhome', 'tapnow', 'xiaoyunque', 'nadou', 'flova', 'seko', 'skywork'].includes(selectedModelOption?.vendor || '')) && Boolean(schema)
      && schema !== latestMeta[schemaKey]
      && JSON.stringify(schema) !== JSON.stringify(latestMeta[schemaKey])
    const syncedMeta = schemaChanged ? { ...latestMeta, [schemaKey]: schema } : latestMeta
    const patch = archetype ? ensureArchetypeNodeMeta(syncedMeta, archetype) : null
    if (!patch || !archetype) {
      if (schemaChanged) updateNode(node.id, { meta: applyVideoDurationFromTitle(latestNode, syncedMeta, selectedModelOption) })
      return
    }
    const preferredModeId = readMeta(syncedMeta, 'preferredArchetypeModeId')
    const preferredMode = archetype.modes.find((mode) => mode.id === preferredModeId)
      || (preferredModeId === 'omni'
        ? archetype.modes.find((mode) => mode.vendorTerm === '全能参考' || mode.id === 'multimodal')
        : undefined)
    const initializedMeta = preferredMode
      ? applyArchetypeModeSwitch(patch, archetype, preferredMode.id)
      : patch
    const promotedModeId = resolveModeForConnectedReferences({ ...latestNode, meta: initializedMeta }, state.nodes, state.edges)
    const modelMeta = promotedModeId ? applyArchetypeModeSwitch(initializedMeta, archetype, promotedModeId) : initializedMeta
    updateNode(node.id, { meta: applyVideoDurationFromTitle(latestNode, modelMeta, selectedModelOption) })
  }, [isGenerationNode, archetype, selectedModelOption, node.id, node.meta, updateNode])
}
