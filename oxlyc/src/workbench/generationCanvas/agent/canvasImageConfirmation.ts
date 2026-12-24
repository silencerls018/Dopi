import type { CanvasChatQuestion } from '../../../../electron/shared/canvasChat'
import type { CanvasTaskAnchor } from '../../../../electron/shared/canvasAssistantQueue'
import type { CanvasImageRequest } from '../../../../electron/shared/canvasImageRequest'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { loadDramaLibrary } from '../../dramaAssets/persistence'
import { imageTarget, taskImage, type TaskInput } from './canvasTaskHistory'

const accept = /^(?:确认|直接|确定|立即)?(?:加入全剧资产库(?:并设为定稿)?|设为定稿|选为定稿|加入候选图)$/u
const final = /(?:(?:设|选|作|定)为|选作|用作)(?:新|正式|当前)?定稿/u
const unsafe = /不要|不再|不设|不替换|不改|暂不|取消|尚未|无需|不用|别|仅作|只作|清单|拆解|提示词|新建|删除|批量|脚本|重新生成|重新出图|[或还]是|或者/u
const assetNames = (text: string) => [...text.matchAll(/[「《“]([^」》”\r\n]+)[」》”]/gu)].map(m => m[1].trim())

/** A provider may ask for a visible library decision. Snapshot the actual
 * result from the host now, not the UI selection at the time of the click. */
export function captureImageReview(input: TaskInput, q: CanvasChatQuestion): Promise<CanvasTaskAnchor> | undefined {
  if (!q.options.some(o => accept.test(o.label)) || !/成图|图片|这张图|配图/u.test(q.prompt)) return
  const ids = input.attachedId ? [input.attachedId] : input.selected
  const image = ids.length === 1 && imageTarget(input.nodes.find(n => n.id === ids[0]))
  if (!image) return
  const review: CanvasTaskAnchor = { stage: 'reviewImage', questionId: q.id, nodeId: image.nodeId, resultId: image.resultId }
  const names = [...new Set(assetNames(q.prompt))]
  if (names.length !== 1) return Promise.resolve(review)
  // Resolve the visible name once, before showing the button. Changes to a
  // different card must not invalidate this decision.
  return loadDramaLibrary<LibraryDocument>(input.projectId).then(({ document }) => {
    const matches = document?.library.assets.filter(card => !card.archived && card.name === names[0])
    if (!document || matches?.length !== 1) return review
    const [card] = matches
    const record = document.generation[card.id]
    review.reviewTarget = { cardId: card.id, cardName: card.name, selectedKey: record?.selected?.mediaKey ?? null,
      provisionalKey: record?.provisional?.mediaKey ?? null }
    return review
  })
}

type Decision = { kind: 'invalid' | 'cancel' } |
  { kind: 'confirmed'; operation: CanvasImageRequest; name?: string; anchor: CanvasTaskAnchor }

/** A provider's button value cannot grant more than the visible prompt and
 * label. Only a click tied to that exact question and image may perform a write. */
export function imageConfirmation(input: TaskInput): Decision | undefined {
  const { choice, history, canvasId } = input
  if (!choice) return
  const message = history.find(m => m.id === choice.messageId)
  const activity = message?.canvasActivity?.find(a => a.toolName === 'oxlyc_ask_user' && a.question?.id === choice.questionId)
  const q = activity?.question
  if (!q || !q.options.some(o => accept.test(o.label)) || !/成图|图片|这张图|配图/u.test(q.prompt)) return
  const option = q.options.find(o => o.id === choice.optionId)
  const previous = history.at(-2)?.canvasRequest
  if (!option || input.fresh || q.originCanvasId !== canvasId || q.answer && q.answer !== choice.optionId ||
      message !== history.at(-1) || message?.role !== 'assistant' || message.status !== 'done' ||
      activity.status !== 'done' || previous?.canvasId !== canvasId ||
      input.text !== '关于“' + q.prompt + '”：' + option.value) return { kind: 'invalid' }
  if (/暂不|取消|不加入|不入库|保留现图/u.test(option.label)) return { kind: 'cancel' }
  if (!accept.test(option.label)) return
  let anchor = previous.task
  if (anchor?.stage !== 'reviewImage' || anchor.questionId !== q.id) {
    // Older clients kept the pin and the preceding host-owned picker.
    // Never reconstruct the image solely from a provider's question.
    const old = history.at(-4)?.canvasRequest
    if (!previous.pinnedNodeId || !previous.pinnedReferenceId || old?.canvasId !== canvasId ||
        previous.pinnedReferenceId !== old.pinnedReferenceId || previous.pinnedNodeId !== old.task?.nodeId ||
        !['chooseFinal','chooseCandidate'].includes(old.task.stage)) return { kind: 'invalid' }
    anchor = old.task
  }
  if (!taskImage(input, anchor)?.remembered || unsafe.test(q.prompt) || unsafe.test(option.value))
    return { kind: 'invalid' }
  const visibleFinal = final.test(q.prompt) || final.test(option.label)
  if (visibleFinal && option.label === '加入候选图' ||
      visibleFinal !== final.test(option.value) || !/加入全剧资产库|入库|设为定稿|选为定稿|加入候选图/u.test(option.value))
    return { kind: 'invalid' }
  const names = [...new Set(assetNames(q.prompt))]
  if (names.length > 1 || visibleFinal && !names[0] || assetNames(option.value).some(name => name !== names[0])) return { kind: 'invalid' }
  return { kind: 'confirmed', anchor, name: names[0], operation: visibleFinal ? 'final' : 'candidate' }
}
