import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { isDramaTaskId } from '../shared/dramaAnalysisTool'
import { isAnalysisListSave } from '../shared/canvasPromptRevision'
import type { CanvasChatQuestion } from '../shared/canvasChat'
import { canvasBreakdownRequest, canvasChoiceAnswer, requestsBreakdownDraft, type BreakdownRequest, type BreakdownSource } from './canvasBreakdownRequest'
import type { CanvasRequestIntent } from '../shared/canvasRequestIntent'
import { isDramaContinuationReply } from '../shared/dramaContinuation'
import { isBreakdownSourceReply } from './canvasBreakdownSource'
import { assetRefresh, type AssetRefresh } from './canvasAssetRefresh'
import { randomUUID } from 'node:crypto'

// A button reply contains both the assistant's question and the selected answer.
// Only the latter can express permission to write the library.
function requestedPublication(message: string): boolean {
  const answer = canvasChoiceAnswer(message).normalize('NFKC')
  const refresh = assetRefresh(answer)
  if (refresh && !refresh.rescan && refresh.mode !== 'append') return true
  if (!answer || answer.length > 500 || /[\r\n]/u.test(answer)) return false
  const text = answer.replace(/\s+/gu, '')
  if (/[?？]|请问|如何|为啥|什么|哪里|能否|是否|可否|能不能|可不可以|有没有|了吗|了没|吗|么|查|看看|看下|看一下|核实|告诉我|解释|教程|办法|进度|状态|情况|失败/u.test(text)) return false
  if (/如果|假如|等我|暂缓|取消|撤销|已入库|已(?:经)?加入|尚未|先别|还是|或者|例如|举例|假设|只拆|仅拆|稍后入库|到时候|等会/u.test(text)) return false
  // A later hold or correction overrides an earlier imperative in the same message.
  if (/暂停|先等等|等一下|先停|(?:先|等).{0,5}(?:确认|核对|审核|看看|预览)|给我看|只要.+就(?:会|能|可以)|(?:先|暂时)?(?:不要|不用|别了|算了)了?(?:$|[,。!;])/u.test(text)) return false
  if (/(?:不|别|勿|无需|禁止)(?:要|用|必)?(?:马上|立即|直接|实际|自动|真的|再)?(?:执行|操作|提交|保存|写入|动手|处理|做)/u.test(text)) return false
  const intent = text.replace(/(?:不|无)(?:用|需要|需|要|必)?(?:再|给我)?(?:补|编|重)?写(?:提示)?词/gu, '')
    .replace(/(?:只|仅)(?:要|需)?(?=(?:把清单|将清单)?(?:加入|放入|铺到|保存到|入库))/gu, '')
  if (/(?:提示词|原词|文案|prompt)(?:也|都|一起|直接|重新)?(?:保存到|写入|加入)(?:全剧)?资产库/iu.test(intent)) return false
  if (/(?:不|别|勿|禁止|暂停|无需|未|没|仅|只)[^,。!;]{0,40}(?:库|发布|建卡)/u.test(intent)) return false
  if (/^(?:请|帮我|给我|直接|现在|把清单)*建(?:立|好)?(?:全剧)?资产库[吧呀啊!。]*$/u.test(intent)) return true
  if (isAnalysisListSave(text)) return true
  if (/(?:加入|加到|加进|添加到|录入|存入|保存到|写入|导入|放入|放到|放进|铺到|铺在|铺进|发布到|发布至)(?:当前|本项目|项目|的)*(?:全剧)?资产库(?:里|中)?(?:吧|一下)?(?:$|[。!,;(]|并|然后|同时|提示词)/u.test(text)) return true
  if (/(?:全剧)?资产库.{0,32}(?:正式发布|发布为|正式入库)|(?:发布|入库).{0,24}(?:到|至|进)(?:全剧)?资产库/u.test(text)) return true
  return /^(?:请|帮我|请帮我|确认|直接|立即|现在|正式|全部|先|给我)*入库(?:吧|[。！!,，]|$)|(?:拆解|清单|分析草稿|资产卡).{0,20}(?:正式|直接|全部)?入库(?:吧|[。！!,，]|$)/u.test(intent)
}

export function checkPublicationChoice(message: string, question: CanvasChatQuestion, automatic = !!canvasBreakdownRequest(message)) {
  if (automatic && (/入库|建卡|加入.{0,5}资产库|写词|写提示词|写作规则|哪套规则|交付位置|放在哪|放到哪/u.test(question.prompt)
    && question.options.some(option => /入库|资产库|只拆|写词|写提示词|稍后写/u.test(option.label))
    || question.options.some(option => /入库|资产库/u.test(option.label)) && question.options.some(option => /画布|节点/u.test(option.label)))) {
    throw new CanvasOperationRejected('直接拆资产，交齐后自动建卡，无需再问写词或入库。', 'delivery_already_chosen')
  }
  const offers = question.options.filter(option => requestedPublication(option.value))
  for (const option of question.options) {
    const mode = assetRefresh(option.value)?.mode
    if (mode && mode !== 'append' && assetRefresh(option.label)?.mode !== mode)
      throw new CanvasOperationRejected('替换选项要在按钮上写清「替换全剧资产」或「替换全剧资产，保留原图」。', 'ambiguous_choice')
  }
  if (!offers.length) return
  if (offers.length === 1 && requestedPublication(message) && question.options.some(option => /画布|节点|分组/u.test(option.label)))
    throw new CanvasOperationRejected('用户已明确选择全剧资产库，无需再问交付位置。请用 status 核对同一任务后按要求入库。', 'delivery_already_chosen')
  if (offers.some(option => !requestedPublication(option.label)))
    throw new CanvasOperationRejected('入库选项的可见按钮也须明确写出「加入全剧资产库」。', 'ambiguous_choice')
}

type Followup = { taskId: string; checking?: boolean; refresh?: AssetRefresh; revision?: number } | { draftTaskId: string } | { sources: BreakdownSource[]; script?: string; scopeCommand: string }

/** A read for one project-bound task authorizes no other task, revision or turn. */
export class CanvasDramaPublication {
  private review?: { taskId: string; revision: number; libraryRevision?: number }
  private refresh?: AssetRefresh
  private sourceRevision?: number
  private readonly attempt = randomUUID()

  get rescanId() { return this.refresh?.rescan ? this.attempt : undefined }
  get policy() {
    return { publicationMode: this.refresh?.mode ?? 'append', missingImages: !!this.refresh?.missing,
      expectedLibraryRevision: this.refresh?.mode !== 'append' ? this.sourceRevision : undefined }
  }
  private publishing?: string
  private activeTask?: string
  private draftTaskId?: string
  private sources?: BreakdownSource[]
  private checkedTasks = new Set<string>()

  static begin(message: string, pending?: Followup) {
    const answer = canvasChoiceAnswer(message)
    if (pending && 'draftTaskId' in pending && isDramaContinuationReply(answer)) {
      const resumed = new CanvasDramaPublication()
      resumed.draftTaskId = pending.draftTaskId
      return resumed
    }
    if (pending && 'sources' in pending && isBreakdownSourceReply(answer, pending.sources))
      return new CanvasDramaPublication({ command: answer, ...pending })
    if (pending && 'taskId' in pending) {
      if (!pending.checking && isDramaContinuationReply(answer)) {
        const resumed = new CanvasDramaPublication({ command: answer }, pending.taskId)
        resumed.refresh = pending.refresh
        resumed.sourceRevision = pending.revision
        return resumed
      }
      // Short affirmative replies only carry over a single, just-checked library task.
      const affirmative = /^(?:那就|现在|赶紧|直接|给我|帮我)*建(?:立|好)?[吧呀啊！!。]*(?:[，,][^，,。！？?!]{0,18}就是(?:让|叫)你建(?:立|好)?[啊呀吗么？?。!]*)?$/u
      if (pending.checking && affirmative.test(answer) && !/先别|不要|暂缓|取消|暂停|不是让|不用/u.test(answer))
        return new CanvasDramaPublication({ command: '建立资产库' }, pending.taskId)
    }
    const turn = new CanvasDramaPublication(canvasBreakdownRequest(message))
    // A fresh draft may decline prior analysis without authorizing a library change.
    if (!turn.request && requestsBreakdownDraft(message) && /重新(?:拆|扫描|提取)|重拆|重扫|从头/u.test(answer))
      turn.refresh = { rescan: true, mode: 'append', missing: false }
    return turn
  }

  constructor(readonly request?: BreakdownRequest, resumeId?: string) {
    this.activeTask = resumeId
    if (request) this.refresh = assetRefresh(request.scopeCommand ?? request.command)
  }

  rememberSources(sources: BreakdownSource[]) {
    if (this.request && !this.activeTask && !this.publishing) this.sources = sources
  }

  // A create review can cover the new analysis draft, never a blanket edit grant.
  private isCreationReview(plan: CanvasRequestIntent | undefined, message: string): boolean {
    return !!plan && !plan.nodeIds && plan.effects.includes('create') && !plan.effects.includes('edit')
      && (!!this.request || !!this.draftTaskId || requestsBreakdownDraft(message))
  }

  // Rechecking a previously approved draft as edit must not grant general edits.
  preserveDraftReview(previous: CanvasRequestIntent, message: string, plan: CanvasRequestIntent) {
    if (plan.nodeIds || !plan.effects.includes('edit') || !this.isCreationReview(previous, message)) return
    plan.effects = [...new Set(plan.effects.map(effect => effect === 'edit' ? 'create' : effect))]
  }

  reviewDraft(plan: CanvasRequestIntent | undefined, message: string, params: Record<string, unknown>) {
    if (!plan || !this.isCreationReview(plan, message)) return plan
    if (params.action === 'start') {
      if (params.rememberPromptSkill === true)
        throw new CanvasOperationRejected('新建拆解不改项目默认写词规则。请省略 rememberPromptSkill。', 'action_not_requested')
      if (this.draftTaskId || this.activeTask && !this.publishing)
        throw new CanvasOperationRejected('本轮已经开始拆解，请继续原任务，不要再次启动。', 'target_out_of_scope')
    } else if (params.action === 'submit') {
      const bound = this.draftTaskId ?? this.activeTask ?? this.publishing
      if (!bound || params.taskId !== bound)
        throw new CanvasOperationRejected('只可提交本轮启动的拆解任务。请核对 start 回执中的 taskId。', 'target_out_of_scope')
    } else return plan
    return { ...plan, effects: ['edit'] as CanvasRequestIntent['effects'] }
  }

  // Only a successful host start can bind a draft. Status and model-supplied IDs cannot.
  recordDraft(plan: CanvasRequestIntent | undefined, message: string, action: unknown, result: unknown) {
    if (this.request || !result || typeof result !== 'object' || !('taskId' in result) || !isDramaTaskId(result.taskId)
      || !('status' in result)) return
    if (action === 'start' && result.status === 'collecting' && this.isCreationReview(plan, message)) this.draftTaskId ??= result.taskId
    if (action === 'submit' && result.taskId === this.draftTaskId &&
        (result.status === 'ready' || result.status === 'analysis' || result.status === 'published')) this.draftTaskId = undefined
  }

  assertSubmission(taskId: unknown) {
    const bound = this.activeTask ?? this.publishing
    if (this.draftTaskId && this.draftTaskId !== taskId || this.request && (this.sources || bound && bound !== taskId))
      throw new CanvasOperationRejected('只能提交本轮已确定的剧本和任务。', 'target_out_of_scope')
  }

  followup(message: string): Followup | undefined {
    if (this.draftTaskId) return { draftTaskId: this.draftTaskId }
    if (this.activeTask) return { taskId: this.activeTask, ...(this.refresh && { refresh: this.refresh, revision: this.sourceRevision }) }
    if (this.sources?.length && this.request) return { sources: this.sources, script: this.request.script,
      scopeCommand: this.request.scopeCommand ?? this.request.command }
    if (this.checkedTasks.size === 1 && this.review && /^(?:你)?(?:已经)?建(?:立|好)?(?:全剧)?资产库(?:了吗|了么|了没|没有)[?？。]*$/u.test(message.trim()))
      return { taskId: this.review.taskId, checking: true }
  }

  // A normal breakdown grants delivery only for the analysis the host actually
  // opened in this turn. Reading an arbitrary status or supplying an ID cannot bind it.
  delivery(action: unknown, result: Record<string, unknown>) {
    if (!this.request || (action !== 'start' && action !== 'submit')) return false
    const id = result.taskId
    if (!isDramaTaskId(id) || result.mode !== 'analysis') return false
    const specified = this.request.command.match(/\b[a-f0-9]{64}\b/gu)
    if (specified && !specified.includes(id)) return false
    if (this.publishing && this.publishing !== id) return false
    if (action === 'start') {
      this.sources = undefined
      this.activeTask ??= id
      if (this.activeTask === id && typeof result.libraryRevision === 'number') this.sourceRevision ??= result.libraryRevision
    }
    if (this.activeTask !== id) return false
    if (result.status === 'published') {
      this.publishing = id
      this.delivered()
      return false
    }
    if (result.status !== 'analysis' || typeof result.total !== 'number' || result.total <= 0 || result.total !== result.completed
      || typeof result.revision !== 'number' || result.revision <= 0 || !Number.isSafeInteger(result.revision)) return false
    this.publishing = id
    return true
  }

  delivered() {
    this.activeTask = undefined
  }

  recordStatus(taskId: unknown, result: unknown) {
    this.review = undefined
    if (!isDramaTaskId(taskId) || !result || typeof result !== 'object') return
    const row = result as Record<string, unknown>
    if (row.taskId === taskId) this.checkedTasks.add(taskId)
    if (row.taskId === taskId && (row.status === 'analysis' || row.status === 'published')
      && typeof row.total === 'number' && row.total > 0 && row.completed === row.total
      && typeof row.revision === 'number' && Number.isSafeInteger(row.revision) && row.revision > 0)
      this.review = { taskId, revision: row.revision, ...(typeof row.libraryRevision === 'number' && { libraryRevision: row.libraryRevision }) }
  }

  authorize(message: string, params: Record<string, unknown>) {
    if (!requestedPublication(message) && !(this.activeTask && this.request?.command === '建立资产库'))
      throw new CanvasOperationRejected('本轮未明确要求将分析清单加入全剧资产库。只查询进度或整理画布时不能入库。', 'action_not_requested')
    const requestedIds = message.match(/\b[a-f0-9]{64}\b/gu)
    if (requestedIds && !requestedIds.includes(String(params.taskId)))
      throw new CanvasOperationRejected('请核对用户指定的分析任务。', 'target_out_of_scope')
    if (!this.review || this.review.taskId !== params.taskId || this.review.revision !== params.revision)
      throw new CanvasOperationRejected('请先在本轮用 status(taskId) 核对已收齐的分析清单，并用该回执的 taskId 和 revision 入库。', 'review_required')
    if (this.sources || this.activeTask && this.activeTask !== params.taskId || this.publishing && this.publishing !== params.taskId)
      throw new CanvasOperationRejected('本轮已选定另一份拆解清单，不能改为发布其他任务。', 'target_out_of_scope')
    const refresh = assetRefresh(canvasChoiceAnswer(message))
    if (refresh?.rescan && this.activeTask !== params.taskId) throw new CanvasOperationRejected('请先用 start 重新扫描，再交付本轮新清单。', 'target_out_of_scope')
    if (refresh && !refresh.rescan) {
      this.refresh = refresh
      this.sourceRevision = this.review.libraryRevision
    }
    this.publishing = this.review.taskId
  }
}
