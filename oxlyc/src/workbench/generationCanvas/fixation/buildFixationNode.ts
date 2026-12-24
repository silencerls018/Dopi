// Tier1「定妆」节点规格构建（纯函数，从 BaseGenerationNode 抽出——规则 9/12：别喂巨壳）。
// 基于一个有图的源节点，算出「{名}·人物三视图」新节点要填什么：标题 / 提示词 / 模型 meta / 位置。
// 不碰 store；调用方拿到 spec 后 addNode + updateNode。

import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from '../model/generationNodeKinds'
import { readCharacterTurnaroundPrompt } from './characterTurnaroundPromptPreference'
import { readSceneTurnaroundPrompt } from './sceneTurnaroundPromptPreference'
import { mediaNodeSize } from '../nodes/nodeSizing'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { toast } from '../../../ui/toast'
import i18n from '../../../i18n'
import { readCachedModelOptions } from '../../../config/modelCatalogCache'
import { resolveComposerModelOption } from '../nodes/composerModelSelection'
import { applyCharacterTurnaroundDefaults } from './characterTurnaroundSettings'

export type FixationNodeSpec = {
  title: string
  prompt: string
  meta: Record<string, unknown>
  position: { x: number; y: number }
  size?: { width: number; height: number }
}

/** 算出定妆新节点的规格；源节点无图则返回 null。 */
export function buildFixationNodeSpec(node: GenerationCanvasNode): FixationNodeSpec | null {
  return buildTurnaroundNodeSpec(node, 'character')
}

export function buildSceneTurnaroundNodeSpec(node: GenerationCanvasNode): FixationNodeSpec | null {
  return buildTurnaroundNodeSpec(node, 'scene')
}

function buildTurnaroundNodeSpec(node: GenerationCanvasNode, subject: 'character' | 'scene'): FixationNodeSpec | null {
  const srcUrl = node.result?.url
  if (!srcUrl) return null
  const name =
    (node.title || '').trim() ||
    i18n.t(subject === 'scene' ? 'generationCommon.derivative.scene' : 'generationCommon.derivative.character')
  const prompt = subject === 'scene' ? readSceneTurnaroundPrompt() : readCharacterTurnaroundPrompt()
  // 上传图不虚构模型：交给 addNode 继承画布默认值，未设默认时由编辑器选可用模型。
  const srcMeta = (node.meta || {}) as Record<string, unknown>
  const modelMeta =
    typeof srcMeta.modelKey === 'string' && srcMeta.modelKey
      ? {
          modelKey: srcMeta.modelKey,
          modelAlias: srcMeta.modelAlias,
          modelVendor: srcMeta.modelVendor,
          vendor: srcMeta.vendor,
          modelLabel: srcMeta.modelLabel,
          imageModel: srcMeta.imageModel,
          imageModelVendor: srcMeta.imageModelVendor,
          archetype: srcMeta.archetype,
          libtvSchema: srcMeta.libtvSchema,
          updreamModel: srcMeta.updreamModel,
          sixhomeModel: srcMeta.sixhomeModel,
          oiioiiModel: srcMeta.oiioiiModel,
          tapnowModel: srcMeta.tapnowModel,
          creativeModel: srcMeta.creativeModel,
          mediaCliModel: srcMeta.mediaCliModel,
          runninghubSchema: srcMeta.runninghubSchema,
          nativeMedia: srcMeta.nativeMedia,
        }
      : {}
  const portraitSize = subject === 'character' ? mediaNodeSize(9, 16) : null
  return {
    title: i18n.t(subject === 'scene'
      ? 'generationCommon.derivative.sceneTurnaroundTitle'
      : 'generationCommon.derivative.fixationTitle', { name }),
    prompt,
    meta: { ...modelMeta, ...(subject === 'character'
      ? { aspect_ratio: '9:16', aspect_ratio_user_set: true, pendingCharacterTurnaroundDefaults: true } : {}) },
    ...(portraitSize ? { size: { width: portraitSize.width, height: portraitSize.height } } : {}),
    position: { x: node.position.x + getNodeSize(node).width + 64, y: node.position.y },
  }
}

/** Tier1「定妆」整动作：建预填好的定妆节点 + 选中 + 提示，不自动生成（不偷花额度）。源无图则 no-op。 */
export function applyFixationMakeup(node: GenerationCanvasNode): void {
  const spec = buildFixationNodeSpec(node)
  if (!spec) return
  const store = useGenerationCanvasStore.getState()
  const created = store.addNode({
    kind: 'image',
    title: spec.title,
    position: spec.position,
    categoryId: node.categoryId,
    prompt: spec.prompt,
    meta: spec.meta,
    size: spec.size,
  })
  // 参考图以画布持久边为唯一真相源：线画得出，生成解析器也从同一条边取源图。
  store.connectNodes(node.id, created.id, 'reference')
  const target = useGenerationCanvasStore.getState().nodes.find(candidate => candidate.id === created.id)
  if (target?.meta?.modelKey) {
    const option = resolveComposerModelOption(target, readCachedModelOptions('image') || [], [])
    if (option && target.meta.modelKey === (option.modelKey || option.value)) {
      store.updateNode(target.id, { meta: applyCharacterTurnaroundDefaults(target.meta, option) }, { undo: false })
    }
  }
  store.selectNode(created.id)
  // 节点出现在画布即反馈，toast 只留有用的下一步引导（弹窗审计 R2）。
  toast(i18n.t('generationCommon.derivative.fixationReady'), 'info')
}

/** 基于当前场景图创建预填“场景三视图”提示词的新节点；只建节点与参考边，不自动生成。 */
export function applySceneTurnaround(node: GenerationCanvasNode): void {
  const spec = buildSceneTurnaroundNodeSpec(node)
  if (!spec) return
  const store = useGenerationCanvasStore.getState()
  const created = store.addNode({
    kind: 'image',
    title: spec.title,
    position: spec.position,
    categoryId: node.categoryId || 'scene',
    prompt: spec.prompt,
    meta: spec.meta,
  })
  store.connectNodes(node.id, created.id, 'reference')
  store.selectNode(created.id)
  toast(i18n.t('generationCommon.derivative.sceneTurnaroundReady'), 'info')
}
