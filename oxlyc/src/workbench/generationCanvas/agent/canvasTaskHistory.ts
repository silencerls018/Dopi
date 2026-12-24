import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import type { GenerationCanvasNode as Node } from '../model/generationCanvasTypes'
import type { CanvasTaskAnchor } from '../../../../electron/shared/canvasAssistantQueue'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import type { CanvasChoiceReply, CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { isCardImageGeneration } from '../../../../electron/shared/canvasAssetFeedback'
import { recallRequest } from './canvasChatRecall'
import { canvasImageRequest, imagePublicationQuery } from '../../../../electron/shared/canvasImageRequest'
import { generationFollowup } from '../../../../electron/shared/canvasGenerationFollowup'
import { canvasImageOrdinal, displayedCanvasImages } from './canvasResultMentions'
import { waitingForName } from './assetCardFollowup'

// Never treat an assistant's prose, a spend notice or another canvas's node as an image receipt.
export function cardDeliveryNode(activity: CanvasChatActivity, projectId: string, canvasId: string) {
  if (!['oxlyc_generate', 'oxlyc_generation_task'].includes(activity.toolName) || activity.status !== 'done' || activity.kind ||
    activity.references?.length !== 1 || activity.targetCanvasId && activity.targetCanvasId !== canvasId) return
  const [ref] = activity.references
  if (ref.kind === 'node' && ref.projectId === projectId && ref.canvasId === canvasId &&
      (!ref.delivery || ref.delivery.type === 'image')) return ref.id
}

export type TaskInput = {
  projectId: string; canvasId: string; text: string; selected: string[]
  nodes: readonly Node[]; history: readonly Message[]; choice?: CanvasChoiceReply
  attachedId?: string; fresh?: boolean
  attachments?: readonly CanvasAssistantAttachment[]
  allowLocalLayout?: boolean
}

export function imageTarget(node?: Node) {
  if (!node || node.status === 'running' || node.status === 'queued' || node.result?.type !== 'image' || !node.result.url || !node.result.id) return
  return { nodeId: node.id, resultId: node.result.id, imageUrl: node.result.url }
}

/** Work in the current conversation only. Stop at a context switch, a
 * different task or a cancelled turn. Do not feed entire transcripts back. */
export function recentTurns({ history, canvasId }: TaskInput, includeGenerated = false) {
  const turns: { user: Message; replies: readonly Message[] }[] = []
  let end = history.length
  for (let i = end - 1; i >= 0 && turns.length < 16; i--) {
    const user = history[i]
    if (user.role !== 'user') continue
    if (user.canvasRequest?.canvasId !== canvasId) break
    const replies = history.slice(i + 1, end)
    if (!replies.length || replies.some(r => r.status === 'cancelled' || r.status === 'error' || r.truncated)) break
    const boundary = user.nativeSkill || user.attachmentAction
    if (boundary && !includeGenerated) break
    turns.push({ user, replies })
    if (boundary) break
    end = i
  }
  return turns
}

export function imageSource(input: TaskInput, id?: string) {
  if (!id) return
  const row = input.history.find(m => m.id === id && m.role === 'user' && m.canvasRequest?.canvasId === input.canvasId)
  const pic = row?.attachments?.[0]
  if (!row || !isCardImageGeneration(row.content) || row.attachments?.length !== 1 || pic?.kind !== 'image' ||
      pic.fromWire || pic.status !== 'ready' || row.nativeSkill || row.attachmentAction ||
      pic.source && (pic.source.projectId !== input.projectId || pic.source.canvasId !== input.canvasId)) return
  if (pic.source && imageTarget(input.nodes.find(node => node.id === pic.source?.nodeId))?.imageUrl !== pic.url) return
  return row
}

const interlude = /^(?:[?？》!！。…]+|.{0,16}(?:之前|刚才|刚刚|前面|上面|最近).{0,12}(?:说|问|原话|消息|记录|要求|聊).{0,16}|(?:整理布局|入库|定稿)是啥意思.{0,4})$/u

const isInterlude = (text: string) => interlude.test(text.trim()) || recallRequest(text)

/** A deictic follow-up can use the last verified write, never a read or a
 * selection copied from a previous draft. Keep the user's live selection first. */
export function continuedNodeTargets(input: TaskInput) {
  const { text, projectId, canvasId, nodes } = input
  if (input.selected.length || input.fresh || input.attachedId || input.choice || text.length > 500 ||
      /删除|安装|全画布|整[个张]画布|其它|其他|剩下|重新创建|新建(?!的)|批量/u.test(text)) return []
  const mention = canvasResultMention(input)
  if (mention) return mention.anchor?.nodeId ? [mention.anchor.nodeId] : []
  if (generationFollowup(text)) {
    const events = recentTurns(input, true)[0]?.replies.flatMap(reply => reply.canvasActivity ?? []) ?? []
    const jobs = events.filter(e => !e.kind && (e.toolName === 'oxlyc_generate' || e.toolName === 'oxlyc_generation_task'))
    const job = jobs.at(-1)?.pendingGeneration
    if (!job || job.projectId !== projectId || job.canvasId !== canvasId || events.some(e => e.question) ||
        jobs.some(e => e.pendingGeneration?.taskId !== job.taskId)) return []
    const node = nodes.find(n => n.id === job.nodeId)
    return node?.meta?.capabilityGenerationId === job.taskId ? [node.id] : []
  }
  if (/生成|出图|生图|资产库|定稿|入库/u.test(text)) return []
  if (!/(?:刚才|刚刚|上一个|上面|之前)(?:你|的|新|建好|建|创建|改好|修改|改|做|做完|加|添加|写好|写|完|那个|这个|这些|那几个|那组|这组){0,8}(?:节点|镜头|分镜|图片|图|视频)|(?:把|在|修改|查看|调整|优化|继续改)(?:它|这个节点|那个节点|这些节点|那几个节点)/u.test(text)) return []
  for (const { user, replies } of recentTurns(input)) {
    if (isInterlude(user.content)) continue
    const events = replies.flatMap(r => r.canvasActivity ?? [])
    if (events.some(e => e.question || e.status !== 'done')) return []
    const writes = events.filter(e => !e.kind && ['oxlyc_add_nodes', 'oxlyc_create_image_node', 'oxlyc_create_video_node',
      'oxlyc_set_node_prompt', 'oxlyc_generate', 'oxlyc_generation_task', 'oxlyc_edit_canvas', 'oxlyc_create_asset_groups'].includes(e.toolName))
    const refs = writes.flatMap(e => e.references ?? []).filter(ref => ref.kind === 'node')
    if (refs.some(r => r.projectId !== projectId || r.canvasId !== canvasId)) return []
    const ids = [...new Set(refs.map(r => r.id))]
    if (!ids.length || ids.length > 50 || ids.length !== 1 && !/这些|那几个|那组|这组/u.test(text)) return []
    if (ids.some(id => !nodes.some(n => n.id === id))) return []
    return ids
  }
  return []
}

export function pendingOriginal(input: TaskInput) {
  let quoted: string | undefined
  for (const { user, replies } of recentTurns(input)) {
    const anchor = user.canvasRequest?.task
    if (anchor) return anchor.stage === 'resume' ? imageSource(input, anchor.sourceId) : undefined
    if (replies.some(r => r.canvasActivity?.some(a => a.toolName === 'oxlyc_generate'))) return
    if (!quoted && /^[1-6]$/u.test(user.content.trim())) {
      const index = input.history.indexOf(user)
      const recall = input.history[index - 1]
      if (!isInterlude(input.history[index - 2]?.content ?? '') || recall?.role !== 'assistant') return
      quoted = quotedLine(recall.content, user.content.trim())
      if (!quoted) return
      continue
    }
    if (replies.some(r => r.canvasActivity?.some(a => a.cardNameRequested && a.feedbackCanvasId === input.canvasId))) {
      const source = imageSource(input, user.canvasRequest?.parentUserId ?? user.id)
      if (source) return !quoted || source.content.trim() === quoted ? source : undefined
      continue
    }
    if (user.attachments?.length || !isInterlude(user.content)) return
  }
}

function quotedLine(reply: string, index: string) {
  const numbered = reply.split('\n').map(s => s.trim().replaceAll('**', '')).filter(s => new RegExp('^' + index + '[.、)）]').test(s))
  if (numbered.length === 1) return numbered[0].slice(2).trim().replace(/^[「“"]|[」”"]$/gu, '')
}

/** Resolve a numbered quote only when the assistant displayed the exact
 * user-authored text, and it still points to the pending task. */
export function numberedRecall(input: TaskInput) {
  const index = /^第?([1-6])(?:个|条|项)?[。.]?$/u.exec(input.text.trim())?.[1]
  if (!index) return
  const last = recentTurns(input)[0]
  if (!last || !isInterlude(last.user.content)) return
  const source = pendingOriginal(input)
  if (source && quotedLine(last.replies.at(-1)?.content ?? '', index) === source.content.trim())
    return source
}

type Mention = { anchor?: CanvasTaskAnchor; bare?: boolean; index?: number; error?: string; attachment?: boolean; query?: boolean }
const missing = '没有找到这次出图中对应的图片，或原图已经变化。请在当前画布选中需要的成图。'
const conflict = '图片序号和当前选择不一致。请只选中要处理的图片，或取消选择后再指定序号。'
const progress = /^(?:现在|刚才|这次|你|任务|图片|生成|出图|的)*(?:进度|怎么样了|好了吗|好了没|到哪了|完成了吗|完成了没|还要多久)(?:如何|怎么样|到哪了|呢|了|啊|呀|[?？!！。])*$/u

function lastOutputs(input: TaskInput, replies: readonly Message[]) {
  for (let i = replies.length - 1; i >= 0; i--) {
    const results = displayedCanvasImages(replies[i], input)
    if (results) return results
  }
}

/** Ordinals refer to a single displayed message. Never stitch two generations
 * together, restore an upload or skip a missing earlier image and renumber. */
export function canvasResultMention(input: TaskInput): Mention | undefined {
  if (input.choice) return
  const ordinal = canvasImageOrdinal(input.text)
  if (!ordinal) return
  const { index, bare, result, attachment, anyFile } = ordinal
  const pending = input.history.at(-2)?.canvasRequest?.task?.stage
  const choosingCard = pending === 'chooseFinal' || pending === 'chooseCandidate' || waitingForName(input.history.at(-1), input.canvasId)
  if (!result && !attachment && choosingCard && (bare || !canvasImageRequest(input.text))) return
  if (ordinal.conflict) return { error: '请明确指定一张图片，并说明是本次附件还是刚生成的成图。' }
  if (attachment || !result && input.attachments?.length) {
    const files = input.attachments?.filter(item => anyFile || item.kind === 'image')
    const file = files?.[index - 1]
    if (!file) return { error: '本条消息里没有对应的附件。请重新附上要使用的文件，历史附件不会自动带入。' }
    const source = file.source
    if (!source) return { attachment: true }
    const image = imageTarget(input.nodes.find(node => node.id === source.nodeId))
    if (source.projectId !== input.projectId || source.canvasId !== input.canvasId ||
        file.kind === 'image' && image?.imageUrl !== file.url) return { error: missing }
    if (!image || file.kind !== 'image') return { attachment: true }
    return { attachment: true, anchor: { stage: 'generated', nodeId: image.nodeId, resultId: image.resultId } }
  }
  if (input.fresh || input.attachments?.length) return { error: conflict }
  const links: CanvasTaskAnchor[] = []
  for (const { user, replies } of recentTurns(input, true)) {
    const rows = lastOutputs(input, replies)
    const task = user.canvasRequest?.task
    if (!rows) {
      if (task && task.stage !== 'resume') {
        links.push(task)
        continue
      }
      if (!user.attachments?.length && (isInterlude(user.content) || imagePublicationQuery(user.content) ||
          progress.test(user.content.trim()))) continue
      break
    }
    const ref = rows[index - 1], d = ref?.delivery
    const node = input.nodes.find(n => n.id === ref?.id)
    const image = imageTarget(node)
    if (!node || !image || !ref) return { error: missing }
    if (task) links.push(task)
    const matched = links.find(link => link.nodeId === node.id && link.resultId === image.resultId)
    if (d ? d.type !== 'image' || d.resultId !== image.resultId || d.cardId !== node.meta?.assetId
      : !matched || rows.length !== 1) return { error: missing }
    if (input.selected.some(id => id !== node.id) || input.attachedId && input.attachedId !== node.id) return { error: conflict }
    const cardId = d?.type === 'image' && d.cardId
    if (cardId && matched?.cardId && matched.cardId !== cardId) return { error: conflict }
    return { index, bare, query: imagePublicationQuery('这张' + ordinal.after),
      anchor: matched ?? { stage: 'generated', nodeId: node.id, resultId: image.resultId,
      ...(cardId && { cardId }) } }
  }
  return { error: missing }
}

/** Old sessions have no typed task links. Only accept the host's real result
 * receipt, never an ID, file path or success claim from assistant prose. */
export function recentImage(input: TaskInput): CanvasTaskAnchor | undefined {
  const mention = canvasResultMention(input)
  if (mention) return mention.anchor
  const turns = recentTurns(input)
  for (const { user, replies } of turns) {
    const task = user.canvasRequest?.task
    if (task) return task.stage === 'resume' ? undefined : task
    const refs = lastOutputs(input, replies)
    if (refs) {
      const node = refs.length === 1 && input.nodes.find(n => n.id === refs[0].id)
      const image = node && imageTarget(node)
      if (!image) return
      const receipt = refs[0].delivery
      if (receipt && (receipt.type !== 'image' || receipt.resultId !== image.resultId || receipt.cardId !== node.meta?.assetId)) return
      const source = turns.map(t => imageSource(input, t.user.id)).find(m => m && node.references?.length === 1 &&
        node.references[0] === m.attachments?.[0].url)
      if (!receipt && (!source || node.history?.some(entry => entry.id !== image.resultId))) return
      return { stage: 'generated', nodeId: image.nodeId, resultId: image.resultId, sourceId: source?.id,
        ...(receipt?.cardId && { cardId: receipt.cardId }) }
    }
    // Legacy publication detours never produced a new generated image.
    if (user.attachments?.length || !isInterlude(user.content) && !imagePublicationQuery(user.content) &&
        !/(?:加入|放入|放到|放进).{0,8}资产库|入库|作为定稿|整理布局|哪回事/u.test(user.content)) return
  }
}

export function taskImage(input: TaskInput, remembered?: CanvasTaskAnchor) {
  if (input.attachedId && input.selected.some(id => id !== input.attachedId)) return
  const ids = input.attachedId ? [input.attachedId] : input.selected
  const previous = input.nodes.find(node => node.id === remembered?.nodeId)
  const current = imageTarget(previous)
  if (ids.length > 1) return
  const selected = ids.length ? input.nodes.find(n => n.id === ids[0]) : undefined
  const explicit = imageTarget(selected)
  if (explicit && explicit.nodeId !== remembered?.nodeId) return { image: explicit, node: selected! }
  if (!current || !previous || current.resultId !== remembered?.resultId) return
  // A draft referencing the same verified result was sometimes left selected
  // by older clients. Other selections must not silently redirect a write.
  if (ids.length && !explicit && !(selected?.references?.length === 1 && selected.references[0] === current.imageUrl &&
      (selected.kind === 'asset' || selected.kind === 'image') && !selected.result)) return
  return { image: current, node: previous, remembered }
}
