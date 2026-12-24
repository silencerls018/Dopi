import { explicitImageContinuation, isImageCorrection, mixedImagePublication } from '../../../../electron/shared/canvasImageRequest'
import { turnPurpose } from '../../../../electron/shared/canvasTurnPurpose'
import type { CanvasTaskAnchor } from '../../../../electron/shared/canvasAssistantQueue'
import { canvasPromptTask } from './canvasPromptTask'
import { libraryTask, type LocalTask } from './canvasLibraryTask'
import { canvasLayoutTask } from './canvasLayoutTask'
import { imageSource, numberedRecall, pendingOriginal, recentImage, taskImage, type TaskInput } from './canvasTaskHistory'

type PromptTask = ReturnType<typeof canvasPromptTask>
type Plan = {
  local?: LocalTask
  prompt?: Omit<PromptTask, 'cardImages'> & { cardImages?: PromptTask['cardImages'] }
  correctionId?: string
  publicationDeferred?: boolean
}
const correctionTool = 'canvas.imageCorrection'
const stop: LocalTask = async () => '原图或资产卡已变化，请重新选择。本次没有重新生成。'

function corrections(input: TaskInput, anchor?: CanvasTaskAnchor) {
  const messages = []
  let id = anchor?.correctionId
  for (let i = input.history.length - 1; id && i >= 0 && messages.length < 6; i--) {
    const m = input.history[i]
    if (m.id !== id || m.role !== 'user' || m.canvasRequest?.canvasId !== input.canvasId) continue
    if (m.canvasRequest.task?.stage !== 'revision' || !isImageCorrection(m.content)) break
    messages.unshift(m.content)
    id = m.canvasRequest.task.correctionId
  }
  return messages
}

/** The host owns target binding and delivery. The assistant writes the
 * creative content. Authority to generate is taken from the current turn. */
export function canvasTaskPlan(input: TaskInput, options: { layoutOnly?: boolean } = {}): Plan {
  const { text, history, canvasId, choice } = input
  if (!choice) {
    const purpose = turnPurpose(text)
    if (!options.layoutOnly && !purpose.cancelled && !purpose.explanation && mixedImagePublication(text))
      return { publicationDeferred: true, prompt: { instruction: text } }
    if (purpose.textTask || purpose.cancelled) return {}
  }
  const layout = canvasLayoutTask(input)
  if (layout) return { local: layout }
  if (options.layoutOnly) return {}
  const local = libraryTask(input)
  if (local) return { local }
  const last = history.at(-1)
  const q = choice && last?.id === choice.messageId && last.canvasActivity?.find(a =>
    a.toolName === correctionTool && a.question?.id === choice.questionId)?.question
  const regenerate = q && q.originCanvasId === canvasId && choice?.optionId === 'render'
  if (q && !regenerate) return { local: async ({ remember }) => {
    const target = recentImage(input)
    if (target?.stage === 'revision') remember({ ...target, stage: 'generated' })
    return '已保留当前图片，未提交新的生成任务。'
  } }
  if (choice?.optionId === 'render' && !regenerate && history.some(m => m.id === choice.messageId &&
      m.canvasActivity?.some(a => a.toolName === correctionTool))) return { local: stop }
  if (regenerate && (input.fresh || input.attachedId)) return { local: stop }
  if (choice && !regenerate || input.fresh || input.attachedId) return {}
  const numbered = numberedRecall(input)
  if (numbered) return { local: async ({ remember }) => {
    remember({ stage: 'resume', sourceId: numbered.id })
    return '已找回这条要求和原底图。你说的是「' + numbered.content + '」。回复“生成”即可继续，本轮没有提交生成。'
  } }
  const authorize = !!regenerate || explicitImageContinuation(text)
  const correction = isImageCorrection(text)
  if (!authorize && !correction) return {}
  const lastImage = recentImage(input)
  const target = taskImage(input, lastImage)
  const remembered = target?.remembered
  const source = lastImage ? imageSource(input, remembered?.sourceId) : pendingOriginal(input)
  if (correction && remembered) {
    const lastRevision = history.at(-2)
    const correctionId = remembered.stage === 'revision' ? lastRevision?.id : remembered.correctionId
    return { local: async ({ remember, report }) => {
      remember({ ...remembered, stage: 'revision', correctionId })
      if (!source) return '已记下这张成图的修改要求。还没有提交生成，请明确要用的底图和生成方式。'
      report({ id: crypto.randomUUID(), toolName: correctionTool, kind: 'question', status: 'done', label: '确认重新生成',
        question: { id: crypto.randomUUID(), prompt: '按新要求用原底图再生成一张吗？会消耗生成额度。',
          options: [{ id: 'render', label: '按新要求生成一张', value: '按新要求使用原底图重新生成一张' },
            { id: 'keep', label: '保留现图', value: '保留现图，暂不生成' }] } })
      return '已记下修改要求，其他细节沿用原设定。'
    } }
  }
  if (!authorize || !source) return regenerate || authorize && lastImage?.cardId && !remembered ? { local: stop } : {}
  if (regenerate && remembered?.stage !== 'revision') return { local: stop }
  const prompt = canvasPromptTask({ ...input, selected: [], history: [], text: source.content, fresh: true, choice: undefined })
  if (prompt.feedback?.mode !== 'cardGenerate') return { local: stop }
  const requests = [source.content]
  if (remembered?.cardName && remembered.cardId)
    requests.push('所指资产卡「' + remembered.cardName + '」[' + remembered.cardId + ']')
  const correctionId = remembered?.stage === 'revision'
    ? history.slice().reverse().find(m => m.role === 'user' && m.canvasRequest?.task === remembered)?.id : remembered?.correctionId
  const edits = corrections(input, remembered && { ...remembered, correctionId })
  return { correctionId, prompt: { ...prompt, instruction: source.content, cardImages: source.attachments,
    parentUserId: source.id, feedback: { ...prompt.feedback, requests,
      reference: edits.length ? '用户对同一张图的最新修改要求，按先后顺序执行，保留未指定部分。' + JSON.stringify(edits) : '' } } }
}
