/**
 * 提示词框 @ 引用的候选来源 + 选中动作。
 *
 * 核心约束（别抄坏竞品那套「语言化引用」）：**@ 到的东西必须落成真实结构化引用**。
 * 所以选中「画布」组要先建一条真边、选中「素材库」组要先落进上传参考槽，
 * 而且两者都得**过同一把能力校验闸**——目标模型收不下这类参考时当场人话拒绝，
 * 绝不插一个「看起来引用了、发送时被静默删掉」的假 chip。
 *
 * 编号一致性也在这里守住：建立引用之后**重新问一次有序参考数组**拿最终下标，
 * 而不是拿建立前的长度猜——槽位排序（边按 order、上传补空位）不保证新来的就在最后。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { showInfoToast } from '../../../utils/showInfoToast'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import { referenceSlotStorage } from './controls/archetypeMeta'
import { validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { buildMentionCandidates, currentMentionReferences, planMentionInsert, type MentionLibraryAsset } from './mentionCandidates'
import type { MentionSuggestionItem } from '../../assets/AssetMentionSuggestionList'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { PromptMentionReference } from '../../assets/promptMentions'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'

export function useNodeMentionSource(node: GenerationCanvasNode, libraryAssets: readonly MentionLibraryAsset[], sceneLooks?: SceneCharacterLooks): {
  /** 有序参考 url（chip 编号真相源，喂 PromptEditor 的 mentionCandidates）。 */
  orderedMentionReferences: PromptMentionReference[]
  mentionSearch: (query: string) => MentionSuggestionItem[]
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

  const mentionSearch = React.useCallback((query: string): MentionSuggestionItem[] => {
    const state = useGenerationCanvasStore.getState()
    const target = state.nodes.find((candidate) => candidate.id === node.id) ?? node
    return buildMentionCandidates({
      target,
      nodes: state.nodes,
      edges: state.edges,
      libraryAssets,
      sceneLooks,
      query,
      // 措辞跟档案走（6home：图1 / 音频1，和真正发出去的 @图1 一致）；档案没声明就沿用
      // 通用 i18n（图片1 / Image 1）——其余档案的显示一个字不变。
      currentLabel: (reference) => reference.label
        ? `${reference.label}${reference.index}`
        : t(reference.kind === 'audio' ? 'assetLibrary.referenceAudioIndexed' : reference.kind === 'video' ? 'assetLibrary.referenceVideoIndexed' : 'assetLibrary.referenceImageIndexed', { index: reference.index }),
    }).map((candidate) => ({
      key: candidate.key,
      url: candidate.url,
      label: candidate.label,
      group: candidate.group,
      assetKind: candidate.assetKind,
      ...(candidate.thumbUrl ? { thumbUrl: candidate.thumbUrl } : {}),
      ...(candidate.semanticTag ? { semanticTag: candidate.semanticTag } : {}),
      ...(candidate.referenceIndex === undefined ? {} : { index: candidate.referenceIndex }),
      ...(candidate.referenceLabel ? { referenceLabel: candidate.referenceLabel } : {}),
    }))
  }, [libraryAssets, node, sceneLooks, t])

  const onMentionSelect = React.useCallback((item: MentionSuggestionItem): PromptMentionReference | null => {
    const plan = planMentionInsert({
      key: item.key,
      url: item.url,
      label: item.label,
      group: item.group,
      assetKind: item.assetKind,
      ...(item.index === undefined ? {} : { referenceIndex: item.index }),
      ...(item.key.startsWith('canvas:') ? { sourceNodeId: item.key.slice('canvas:'.length) } : {}),
    })
    // 已经是参考 → 直接插 chip（编号与措辞照真相源给的那一份）。
    if (plan.kind === 'insert') {
      const state = useGenerationCanvasStore.getState()
      const known = currentMentionReferences(node, state.nodes, state.edges)
        .find((candidate) => candidate.url === item.url)
      return known ?? { url: item.url, kind: plan.assetKind, index: plan.index }
    }

    const store = useGenerationCanvasStore.getState()
    const target = store.nodes.find((candidate) => candidate.id === node.id)
    if (!target) return null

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
      // 素材库素材 → 落进同媒体类型的数组参考槽（与拖文件进卡同一条存储路径）。
      const slot = resolveReferenceSlots(target, store.nodes, store.edges).find((candidate) => candidate.accept.includes(plan.assetKind))
      if (!slot) { showInfoToast(t('connection.unsupported')); return null }
      if (slot.fills.length >= slot.max) {
        showInfoToast(t('connection.slotsFull', { max: slot.max }))
        return null
      }
      const storage = referenceSlotStorage({ kind: slot.slotKind })
      if (!storage) return null
      const meta = (target.meta || {}) as Record<string, unknown>
      const existing = Array.isArray(meta[storage.metaKey]) ? (meta[storage.metaKey] as string[]) : []
      if (!existing.includes(plan.url)) {
        store.updateNode(node.id, { meta: { ...meta, [storage.metaKey]: [...existing, plan.url] } })
      }
    }

    // 建立完再问一次最终顺序——槽位排序不保证新来的排在最后（边按 order、上传只补空位）。
    const after = useGenerationCanvasStore.getState()
    const afterTarget = after.nodes.find((candidate) => candidate.id === node.id)
    if (!afterTarget) return null
    const reference = currentMentionReferences(afterTarget, after.nodes, after.edges).find((candidate) => candidate.url === plan.url)
    if (!reference) {
      // 引用没真落进槽（例如被 placeAt 丢弃）→ 不插 chip，且明着说，别静默。
      showInfoToast(t('connection.referenceFull'))
      return null
    }
    return reference
  }, [node, t])

  return { orderedMentionReferences, mentionSearch, onMentionSelect }
}
