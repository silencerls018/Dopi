/**
 * 提示词框 @ 引用的候选来源 + 选中动作。
 *
 * 核心约束（别抄坏竞品那套「语言化引用」）：**@ 到的东西必须落成真实结构化引用**。
 * 本画布主结果连线，历史版本和项目素材固定到上传参考槽，
 * 而且两者都得**过同一把能力校验闸**——目标模型收不下这类参考时当场人话拒绝，
 * 绝不插一个「看起来引用了、发送时被静默删掉」的假 chip。
 *
 * 编号一致性也在这里守住：建立引用之后**重新问一次有序参考数组**拿最终下标，
 * 而不是拿建立前的长度猜——槽位排序（边按 order、上传补空位）不保证新来的就在最后。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { selectedSharedDiagramSource, shotDiagramMentionForInsert } from './shotDiagramMentionChoices'
import { showInfoToast } from '../../../utils/showInfoToast'
import { applyArchetypeModeSwitch, referenceSlotStorage } from './controls/archetypeMeta'
import { resolveReferencePanel } from './referenceNumbering'
import { resolveAssetPick } from './resolveAssetPick'
import { addAssetUrlToNode } from './nodeAssetWrite'
import { archetypeForNode, resolveModeForReferenceDemand, validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { buildMentionCandidates, currentMentionReferences, planMentionInsert, type MentionLibraryAsset } from './mentionCandidates'
import type { MentionSuggestionItem } from '../../assets/AssetMentionSuggestionList'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { PromptMentionReference } from '../../assets/promptMentions'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'

export function useNodeMentionSource(node: GenerationCanvasNode, libraryAssets: readonly MentionLibraryAsset[], sceneLooks?: SceneCharacterLooks): {
  /** 有序参考 url（chip 编号真相源，喂 PromptEditor 的 mentionCandidates）。 */
  orderedMentionReferences: PromptMentionReference[]
  mentionSearch: (query: string, insideAssetSection?: boolean, additionalAssets?: readonly MentionLibraryAsset[]) => MentionSuggestionItem[]
  /** 选中候选 → 真正的 chip 引用（编号 + 档案措辞）；建引用失败返回 null = 不插 chip。 */
  onMentionSelect: (item: MentionSuggestionItem) => PromptMentionReference | null
} {
  const { t } = useTranslation()
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const edges = useGenerationCanvasStore((state) => state.edges)

  const orderedMentionReferences = React.useMemo(
    () => currentMentionReferences(node, nodes, edges),
    [node, nodes, edges],
  )

  const mentionSearch = React.useCallback((query: string, insideAssetSection = false, additionalAssets?: readonly MentionLibraryAsset[]): MentionSuggestionItem[] => {
    const state = useGenerationCanvasStore.getState()
    const target = state.nodes.find((candidate) => candidate.id === node.id) ?? node
    const project = useProjectCanvasStore.getState()
    return buildMentionCandidates({
      target,
      nodes: state.nodes,
      edges: state.edges,
      libraryAssets: additionalAssets?.length ? [...libraryAssets, ...additionalAssets] : libraryAssets,
      activeCanvasId: project.activeCanvasId,
      canvases: project.canvases,
      insideAssetSection,
      sceneLooks,
      query,
      // 措辞跟档案走（6home：图1 / 音频1，和真正发出去的 @图1 一致）；档案没声明就沿用
      // 通用 i18n（图片1 / Image 1）——其余档案的显示一个字不变。
      currentLabel: (reference) => reference.label
        ? `${reference.label}${reference.index}`
        : t(reference.kind === 'audio' ? 'assetLibrary.referenceAudioIndexed' : reference.kind === 'video' ? 'assetLibrary.referenceVideoIndexed' : 'assetLibrary.referenceImageIndexed', { index: reference.index }),
    }).map(item => item.referenceIndex === undefined ? item : { ...item, index: item.referenceIndex })
  }, [libraryAssets, node, sceneLooks, t])

  const onMentionSelect = React.useCallback((item: MentionSuggestionItem): PromptMentionReference | null => {
    if (item.key.startsWith('shot-diagram:')) {
      const state = useGenerationCanvasStore.getState()
      const target = state.nodes.find(candidate => candidate.id === node.id)
      const reference = target && shotDiagramMentionForInsert(target,state.nodes,state.edges,item.url)
      if (!reference) showInfoToast(t('connection.diagramUnavailable'))
      if (target && reference) {
        const selected=selectedSharedDiagramSource(target,state.nodes,state.edges,item.key,item.url)
        if (selected && validateReferenceEdge(selected,target,'character_ref').ok)
          state.connectNodes(selected.id,target.id,'character_ref')
      }
      return reference ?? null
    }
    const store = useGenerationCanvasStore.getState()
    const target = store.nodes.find((candidate) => candidate.id === node.id)
    if (!target) return null
    const known = currentMentionReferences(target, store.nodes, store.edges)
      .find((candidate) => candidate.url === item.url && candidate.kind === item.assetKind)
    if (known) return known
    // The graph can change while the picker is open. Never reuse a stale number
    // or silently connect to a newly promoted result.
    if (item.group === 'current') {
      showInfoToast(t('connection.resultUnavailable'))
      return null
    }
    const pick = resolveAssetPick({ ...item, kind: item.assetKind }, target.id, store.nodes)
    if (pick.type === 'invalid') {
      showInfoToast(t(pick.reason === 'self_reference' ? 'connection.selfReference' : 'connection.resultUnavailable'))
      return null
    }
    const plan = planMentionInsert({ ...item, sourceNodeId: pick.type === 'edge' ? pick.sourceNodeId : undefined })

    if (plan.kind === 'connect') {
      const source = store.nodes.find((candidate) => candidate.id === plan.sourceNodeId)
      if (!source) return null
      // 和手动拖把柄同一把闸：收不下就当场说清，不留假引用。
      const verdict = validateReferenceEdge(source, target, undefined)
      if (!verdict.ok) {
        showInfoToast(
          verdict.reason === 'source_not_referenceable'
            ? t('connection.sourceUnavailable')
            : t('connection.unsupported'),
        )
        return null
      }
      store.connectNodes(plan.sourceNodeId, node.id)
    } else {
      // Historical results share the same exact-file path and capacity checks as +.
      // A new text-to-image node may expose its edit slots only after the first
      // reference. Resolve them prospectively; the file write switches mode atomically.
      const model = target.kind === 'image' && plan.assetKind === 'image' && archetypeForNode(target)
      const mode = model && resolveModeForReferenceDemand(model, target.meta, [{ slots: ['image_ref', 'first_frame'], asset: 'image' }])
      const receiver = model && mode ? { ...target, meta: applyArchetypeModeSwitch(target.meta ?? {}, model, mode) } : target
      const slots = resolveReferencePanel(receiver, store.nodes, store.edges).slots.filter(row =>
        row.slot.accept.includes(plan.assetKind) && row.kind === plan.assetKind)
      if (!slots.length) { showInfoToast(t('connection.unsupported')); return null }
      const room = slots.find(row => row.urls.length + row.pending < row.slot.max)
      if (!room) {
        showInfoToast(t('connection.slotsFull', { max: slots.reduce((sum, row) => sum + row.slot.max, 0) }))
        return null
      }
      const { slot } = room
      const storage = referenceSlotStorage({ kind: slot.slotKind })
      if (!storage) return null
      if (storage.isArray) {
        const result = addAssetUrlToNode(node.id, {
          metaKey: storage.metaKey, label: slot.label, min: slot.min, max: slot.max,
          accept: plan.assetKind, numbered: slot.numbered,
        }, plan.url)
        if (result.status === 'full') {
          showInfoToast(t('connection.slotsFull', { max: result.max }))
          return null
        }
      } else {
        store.updateNode(node.id, { meta: { ...target.meta, [storage.metaKey]: plan.url } })
      }
    }

    // 建立完再问一次最终顺序——槽位排序不保证新来的排在最后（边按 order、上传只补空位）。
    const after = useGenerationCanvasStore.getState()
    const afterTarget = after.nodes.find((candidate) => candidate.id === node.id)
    if (!afterTarget) return null
    const reference = currentMentionReferences(afterTarget, after.nodes, after.edges)
      .find((candidate) => candidate.url === plan.url && candidate.kind === plan.assetKind)
    if (!reference) {
      // 引用没真落进槽（例如被 placeAt 丢弃）→ 不插 chip，且明着说，别静默。
      showInfoToast(t('connection.referenceFull'))
      return null
    }
    return reference
  }, [node, t])

  return { orderedMentionReferences, mentionSearch, onMentionSelect }
}
