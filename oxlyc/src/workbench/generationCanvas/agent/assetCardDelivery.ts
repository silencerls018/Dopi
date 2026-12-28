import { chatText } from '../../../../electron/shared/canvasChatCopy'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { DramaAsset } from '../../dramaAssets/model'
import { loadDramaLibrary } from '../../dramaAssets/persistence'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { cardDeliveryNode } from './canvasTaskHistory'

type Target = { projectId: string; canvasId: string; card: DramaAsset; base: CanvasAssistantAttachment }

function resultNode(projectId: string, canvasId: string, id: string) {
  const project = useProjectCanvasStore.getState()
  if (project.projectId !== projectId) return
  const snapshot = project.activeCanvasId === canvasId ? useGenerationCanvasStore.getState()
    : project.canvases.find(c => c.id === canvasId)?.snapshot
  return snapshot?.nodes.find(n => n.id === id)
}

export async function deliverCardImage({ projectId, canvasId, card, base }: Target, id: string) {
  const node = resultNode(projectId, canvasId, id)
  const result = node?.result
  const prompt = result?.provenance?.prompt || node?.prompt
  if (node?.kind !== 'image' || node.references?.length !== 1 || node.references[0] !== base.url ||
    result?.type !== 'image' || !result.url || !prompt?.trim() || !result.provenance?.modelKey)
    throw new Error(chatText('无法核实新节点的底图和出图记录。', 'Can’t verify the new node’s reference image and generation record.'))
  const { publishCanvasCardImage } = await import('../../dramaAssets/canvasCardPublication')
  const { document } = await loadDramaLibrary<LibraryDocument>(projectId)
  const expectedSelectedKey = document?.generation[card.id]?.selected?.mediaKey ?? null
  const saved = await publishCanvasCardImage({ projectId, canvasId, nodeId: id, resultId: result.id,
    imageUrl: result.url, cardId: card.id, cardName: card.name, finalize: false, expectedSelectedKey,
    expectedCategory: card.category, expectedPrompt: card.prompt ?? '', expectedBaseUrl: base.url })
  return { resultId: result.id, saved }
}

/** A paid task can finish before the assistant finishes talking. Start the
 * candidate save once, and settle it even if the model connection then fails. */
export function cardImageDelivery(target: Target, report: (activity: CanvasChatActivity) => void,
  remember: (nodeId: string, resultId: string, mediaKey: string) => void) {
  let saving: Promise<void> | undefined
  let attempted = false
  return {
    accept(activity: CanvasChatActivity) {
      if (activity.toolName === 'oxlyc_generate' && activity.kind === 'notice') attempted = true
      const id = cardDeliveryNode(activity, target.projectId, target.canvasId)
      if (!id || saving) return
      const notice = { id: crypto.randomUUID(), toolName: 'canvas.feedbackCard', kind: 'notice' as const,
        label: chatText('全剧资产库', 'Project asset library'), feedbackCanvasId: target.canvasId }
      saving = deliverCardImage(target, id).then(({ resultId, saved }) => {
        remember(id, resultId, saved.mediaKey)
        report({ ...notice, status: 'done', message: chatText('新图已加入「', 'Added the new image to the candidates for “') + target.card.name + chatText('」的候选图，原定稿保留。', '”. The approved image was kept.') })
      }, () => {
        report({ ...notice, status: 'error', message: chatText('画布已收到图片，未能加入「', 'The image is on the canvas but wasn’t added as a candidate for “') + target.card.name + chatText('」的候选图。请从新节点手动添加，无需再次生成。', '”. Add it manually from the new node. No need to generate it again.') })
      })
    },
    pending: () => saving,
    unverifiedReply(reply: string) {
      const notice = attempted ? chatText('已收到费用提醒，但没有收到新图片节点的完成回执。请先核对画布任务，避免重复生成。', 'A cost notice was received, but the new image node did not confirm completion. Check canvas tasks to avoid duplicate generation.')
        : chatText('没有收到新图片节点的完成回执，尚未添加候选图。', 'The image node did not confirm completion. No candidate was added.')
      // Preserve provider diagnostics and drafted text. Do not present a
      // verbal completion claim as evidence of a successful delivery.
      const claimsSuccess = /(?:已(?:经)?|成功)(?:为你|帮你|完成|生成|出图|提交|添加|创建|保存|放到|放入)|(?:生成|出图|提交|添加|创建|保存)(?:成功|完成)|^(?:完成|搞定|好了)[!！。\s]*$/u.test(reply)
      return claimsSuccess || !reply.trim() ? notice : notice + '\n\n' + reply
    },
  }
}
