import type { CanvasTaskAnchor } from '../../../../electron/shared/canvasAssistantQueue'
import { canvasImageRequest, imagePublicationQuery, publicationText, type CanvasImageRequest } from '../../../../electron/shared/canvasImageRequest'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import type { DramaAsset } from '../../dramaAssets/model'
import { loadDramaLibrary } from '../../dramaAssets/persistence'
import { feedbackCardCandidates } from './assetFeedbackCards'
import { compactCardName, distinctiveName } from './feedbackCardSubject'
import { canvasResultMention, imageSource, recentImage, taskImage, type TaskInput } from './canvasTaskHistory'
import { imageConfirmation } from './canvasImageConfirmation'
import { cardChoiceAnswer, cardNameMatches } from './cardChoiceAnswer'

export type TaskHandlers = {
  remember: (task: CanvasTaskAnchor) => void
  report: (activity: CanvasChatActivity) => void
  cancelled: () => boolean
}
export type LocalTask = (handlers: TaskHandlers) => Promise<string>
const toolName = 'canvas.publishImage'
const pickStage = (stage?: string) => stage === 'chooseFinal' || stage === 'chooseCandidate'
const stale = '原来的图片或选择已变化。请重新选中一张成图，再说明要保存到的资产卡。'
const invalid: LocalTask = async () => stale

function verifiedLibraryStatus(input: TaskInput, mention?: ReturnType<typeof canvasResultMention>): LocalTask | undefined {
  if (input.choice || input.fresh || !mention?.query && !imagePublicationQuery(input.text)) return
  const anchor = taskImage(input, mention?.anchor ?? recentImage(input))?.remembered
  if (anchor && pickStage(anchor.stage)) return async handlers => {
    handlers.remember(anchor)
    return '这次还没有入库，仍需要确认目标资产卡。请回复“我选”加完整卡名。'
  }
  if (!anchor?.mediaKey || !anchor.cardId) return
  return async handlers => {
    const { document } = await loadDramaLibrary<LibraryDocument>(input.projectId)
    const card = document?.library.assets.find(c => !c.archived && c.id === anchor.cardId)
    if (!card || !document) return '原资产卡已变更，无法核实这张图的入库状态。'
    const record = document.generation[card.id]
    const selected = record?.selected?.mediaKey === anchor.mediaKey
    const saved = record?.history?.some(item => item.mediaKey === anchor.mediaKey)
    handlers.remember({ ...anchor, stage: selected ? 'final' : saved ? 'candidate' : 'generated' })
    return '已核对全剧资产库「' + card.name + '」。' + (selected ? '这张图是当前定稿。'
      : saved ? '这张图已在候选图中，还没有设为定稿。' : '未在该卡的候选图或定稿中找到这张图。')
  }
}

function namedCards(cards: DramaAsset[], text: string) {
  const name = /[「《]([^」》]+)[」》]/u.exec(text)?.[1] ??
    /(?:资产库(?:里|中)?的?|保存到|加入|放到|放入到?|作为|设为)(?!到?(?:全剧)?资产库)([^，,。！？!]{2,60}?)(?:的定稿|资产卡|卡片|的候选|[,，。]|$)/u.exec(text)?.[1]
  if (name && distinctiveName(name) && !/^(?:里面|面去|里去|到?定稿|正式版|最终|候选|全剧|资产库|这张|这个|就用|原卡)/u.test(name)) {
    const matches = feedbackCardCandidates(cards, ['我说的是' + name])
    if (matches.length || !/^(?:去吧|去啊|吧|里吧|里去吧|作为定稿|然后)/u.test(name)) return matches
  }
  const body = compactCardName(text)
  const found = cards.filter(card => distinctiveName(card.name) && body.includes(compactCardName(card.name)))
  if (found.length) return found.filter(c => !found.some(b => b.name !== c.name && b.name.includes(c.name)))
}

function answer(cards: DramaAsset[], text: string) {
  if (!text || /所指资产卡「/u.test(text)) return []
  const requested = text.trim().replace(/^(?:这个是|这张是|这就是|这是|我选|就选|我说的是|我指的是|就用|用|选)/u, '').trim().replace(/[!！。]$/u, '')
  return feedbackCardCandidates(cards, ['我说的是' + requested])
}

// Reference links can identify likely cards even for an untitled image from
// an earlier session. Never commit by inference from another node.
function relatedCards(input: TaskInput, cards: DramaAsset[], url: string) {
  const ids = new Set(input.nodes.filter(n => n.references?.length === 1 && n.references[0] === url)
    .map(n => n.meta?.assetId).filter(Boolean))
  return cards.filter(c => ids.has(c.id))
}

function choose(cards: DramaAsset[], finalize: boolean, input: TaskInput, target: CanvasTaskAnchor, handlers: TaskHandlers) {
  const action = finalize ? '设为定稿' : '添加候选图'
  handlers.remember({ ...target, stage: finalize ? 'chooseFinal' : 'chooseCandidate' })
  const options = cards.length <= 6 ? cards.map(card => ({ id: card.id, label: card.name,
    value: '将这张成图保存到「' + card.name + '」并' + action })) : []
  if (options.length && options.every(o => o.id.length <= 300 && o.label.length <= 100)) {
    handlers.report({ id: crypto.randomUUID(), toolName, label: '选择目标资产卡', kind: 'question', status: 'done',
      question: { id: crypto.randomUUID(), directionCanvasId: input.canvasId, promptTarget: true,
        prompt: '要在全剧资产库的哪张卡上' + action + '？', options } })
    return finalize ? '选好卡片后将直接设为定稿，旧版保留在历史中。' : '选好卡片后只添加候选图，保留当前定稿。'
  }
  handlers.report({ id: crypto.randomUUID(), toolName: 'canvas.feedbackCard', feedbackCanvasId: input.canvasId,
    cardNameRequested: true, label: '等待资产卡名称', status: 'done' })
  return '已定位成图。请回复“我选”加完整卡名，确认要在哪张资产卡上' + action + '。'
}

/** Bind the actual result before any asynchronous lookup. No native provider,
 * shell command, paid generation or canvas mutation is needed to publish it. */
export function libraryTask(input: TaskInput): LocalTask | undefined {
  const mention = canvasResultMention(input)
  if (mention?.error) return async () => mention.error!
  const { projectId, canvasId, choice, history } = input
  if (mention?.bare && mention.anchor?.nodeId) {
    const anchor = mention.anchor, id = mention.anchor.nodeId
    return async handlers => {
      handlers.remember(anchor)
      handlers.report({ id: crypto.randomUUID(), toolName: 'canvas.locateResult', label: '定位成图', status: 'done',
        references: [{ kind: 'node', projectId, canvasId, id }] })
      return '已定位到上次出图的第 ' + mention.index + ' 张。'
    }
  }
  const status = verifiedLibraryStatus(input, mention)
  if (status) return status
  const text = publicationText(input.text)
  const last = history.at(-1)
  const previous = history.at(-2)?.canvasRequest
  const pending = previous?.canvasId === canvasId && pickStage(previous.task?.stage) && last?.role === 'assistant'
    && last.status === 'done' && !last.truncated ? previous.task : undefined
  const question = last?.canvasActivity?.find(a => a.toolName === toolName && a.status === 'done' &&
    a.question?.directionCanvasId === canvasId && a.question.originCanvasId === canvasId)?.question
  const picked = choice && last?.id === choice.messageId && question?.id === choice.questionId
    ? question.options.find(o => o.id === choice.optionId) : undefined
  if (choice && history.find(m => m.id === choice.messageId)?.canvasActivity?.some(a => a.toolName === toolName) &&
      (!pending || !picked || !question || question.answer && question.answer !== choice.optionId ||
       input.text !== '关于“' + question.prompt + '”：' + picked.value || input.fresh)) return invalid
  const typed = pending && !mention && !input.fresh && !choice && !question?.answer
    ? cardChoiceAnswer(input.text, question?.options ?? [], projectId) : undefined
  let operation: CanvasImageRequest | undefined = !choice ? canvasImageRequest(text) : undefined
  if (!operation && pending && (picked || typed)) operation = pending.stage === 'chooseFinal' ? 'final' : 'candidate'
  const decision = imageConfirmation(input)
  if (decision?.kind === 'invalid') return invalid
  if (decision?.kind === 'cancel') return async () => '已取消，未改动资产库。'
  const confirmation = decision?.kind === 'confirmed' ? decision : undefined
  if (confirmation) operation = confirmation.operation
  if (!operation) return
  if (mention?.attachment && (!mention.anchor || input.selected.some(id => id !== mention.anchor?.nodeId) ||
      input.attachedId !== mention.anchor.nodeId)) return async () => '请只选中要入库的画布成图。没有将附件或其他图片写入资产库。'
  const remembered = confirmation?.anchor ?? mention?.anchor ?? recentImage(input)
  const result = taskImage(input, remembered)
  if (!result && !remembered && !input.selected.length && !input.attachedId && !/成图|图片|这张|那张|这幅/u.test(text)) return
  if (!result || input.fresh && !input.attachedId || (picked || typed) && !result.remembered) return invalid
  const { image, node } = result
  const link = result.remembered
  const target: CanvasTaskAnchor = { nodeId: image.nodeId, resultId: image.resultId, sourceId: link?.sourceId, stage: operation }
  const finalize = operation === 'final'
  return async handlers => {
    const { document, revision } = await loadDramaLibrary<LibraryDocument>(projectId)
    if (handlers.cancelled()) return ''
    const reviewed = confirmation?.anchor ?? ((picked || typed) ? pending : undefined)
    if (reviewed?.libraryRevision !== undefined && reviewed.libraryRevision !== revision)
      return '选择期间资产库已更新，请重新核对卡片和成图。没有覆盖新版本。'
    target.libraryRevision = revision
    const cards = document?.library.assets.filter(card => !card.archived) ?? []
    if (!document || !cards.length) return '全剧资产库还没有在用的卡片，请先建立资产卡。画布和资产库都没有改动。'
    const selectedCard = picked ?? typed?.option
    let matches: DramaAsset[] | undefined
    if (confirmation?.name) {
      matches = cards.filter(c => c.name === confirmation.name)
      if (matches.length !== 1) return stale
      const baseline = confirmation.anchor.reviewTarget
      // Older provider questions without a snapshot need a fresh host choice.
      if (!baseline && confirmation.anchor.libraryRevision === undefined)
        return choose(matches, finalize, input, target, handlers)
      const record = document.generation[matches[0].id]
      if (baseline && (matches[0].id !== baseline.cardId || matches[0].name !== baseline.cardName ||
          (record?.selected?.mediaKey ?? null) !== baseline.selectedKey ||
          (record?.provisional?.mediaKey ?? null) !== baseline.provisionalKey))
        return '确认期间目标资产卡或选图已变更。请核对后再确认，原有版本未改动。'
    } else if (selectedCard) {
      matches = cards.filter(c => c.id === selectedCard.id && c.name === selectedCard.label)
      if (matches.length !== 1) return stale
    } else if (typed) {
      matches = cards.filter(card => compactCardName(card.name) === typed.name)
      if (!matches.length) matches = cards.filter(card => cardNameMatches(typed.name, card.name, card.category))
      if (!matches.length) {
        const partial = cards.filter(card => compactCardName(card.name).includes(typed.name))
        if (partial.length) return choose(partial, finalize, input, target, handlers)
        const suggestions = relatedCards(input, cards, image.imageUrl)
        if (suggestions.length) return choose(suggestions, finalize, input, target, handlers)
      }
    } else {
      matches = !choice ? namedCards(cards, text) : undefined
      const cardId = link?.cardId ?? node.meta?.assetId
      if (mention && cardId && matches?.some(card => card.id !== cardId)) return stale
      if (!matches && cardId) {
        matches = cards.filter(c => c.id === cardId && (!link?.cardName || c.name === link.cardName))
        if (!matches.length) return stale
      }
      const source = imageSource(input, link?.sourceId)
      if (!matches && source) matches = feedbackCardCandidates(cards, [source.content])
      if (!matches) {
        const suggestions = relatedCards(input, cards, image.imageUrl)
        if (suggestions.length) return choose(suggestions, finalize, input, target, handlers)
      }
      if (!matches && node.title.trim()) {
        // A title alone is a hint, not a verified relationship to the card.
        return choose(answer(cards, node.title), finalize, input, target, handlers)
      }
    }
    if (matches?.length !== 1 || (confirmation && !confirmation.name))
      return choose(matches ?? [], finalize, input, target, handlers)
    const [card] = matches
    const expectedSelectedKey = document.generation[card.id]?.selected?.mediaKey ?? null
    const { publishCanvasCardImage } = await import('../../dramaAssets/canvasCardPublication')
    if (handlers.cancelled()) return ''
    const saved = await publishCanvasCardImage({ projectId, canvasId, ...image, cardId: card.id, cardName: card.name,
      finalize, expectedSelectedKey, expectedProvisionalKey: confirmation?.anchor.reviewTarget?.provisionalKey,
      isCancelled: handlers.cancelled })
    handlers.remember({ ...target, cardId: card.id, cardName: card.name, mediaKey: saved.mediaKey,
      stage: saved.finalized ? 'final' : 'candidate' })
    handlers.report({ id: crypto.randomUUID(), toolName, status: 'done', label: '已核对全剧资产库',
      message: saved.finalized ? '已核实定稿' : '已核实候选图',
      references: [{ kind: 'node', projectId, canvasId, id: image.nodeId }] })
    const title = '「' + saved.cardName + '」'
    if (saved.finalized) return saved.changed ? '已将这张图设为' + title + '的定稿，原有版本已保留。' : '这张图已经是' + title + '的定稿。'
    return '这张图已在' + title + '的候选图中，原定稿未变。'
  }
}
