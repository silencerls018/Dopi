import { deliveredCanvasFile, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'

const actions = {
  generated: '素材生成', created: '创建节点', deleted: '删除节点', layout: '画布排版',
  connected: '连接节点', disconnected: '断开连线', edited: '更新节点', prompt: '保存资产卡提示词',
  published: '写入全剧资产库', final: '选为定稿', deletedScenes: '删除子项目',
}
type Action = keyof typeof actions
type Turn = { request: string; reply: string; events: readonly CanvasChatActivity[]; selectedNodeIds?: readonly string[]; canvasId?: string }

// Legacy activities did not carry a mutation field. Only inspect host labels
// and receipt messages here, never the model's final answer.
function noWrite(event: CanvasChatActivity) {
  if (event.mutation?.state === 'preview' || event.mutation?.state === 'unchanged') return true
  return /^(?:预览画布修改|预览删除影响)$/u.test(event.label) ||
    event.toolName === 'oxlyc_asset_prompt_rewrite' && !!event.message?.endsWith('资产卡提示词已与提交内容一致。') ||
    /^(?:已预览影响，未修改画布|内容已一致，未修改画布|未产生修改|未移动节点)/u.test(event.message ?? '')
}

function actionFor(event: CanvasChatActivity): Action | undefined {
  switch (event.toolName) {
    case 'oxlyc_generate': case 'oxlyc_generation_task': return 'generated'
    case 'oxlyc_add_nodes': case 'oxlyc_create_image_node': case 'oxlyc_create_video_node':
    case 'oxlyc_create_asset_groups': return 'created'
    case 'oxlyc_delete_nodes': return 'deleted'
    case 'oxlyc_delete_subprojects': return 'deletedScenes'
    case 'oxlyc_organize_canvas': return 'layout'
    case 'oxlyc_connect_nodes': return 'connected'
    case 'oxlyc_set_node_prompt': return 'edited'
    case 'oxlyc_asset_prompt_rewrite': return 'prompt'
    case 'oxlyc_edit_canvas':
      if (/排列|分组/u.test(event.label)) return 'layout'
      if (/断开/u.test(event.label)) return 'disconnected'
      if (/复制/u.test(event.label)) return 'created'
      if (/更新|预览/u.test(event.label) || event.status !== 'done') return 'edited'
  }
}

/** This runs after combining the final provider response and any streamed
 * content. A tool-only turn may legitimately finish with a card or a write.
 * Discovery, reading a file, and a fee reminder are not a delivered answer. */
export function assertCanvasReplyDelivered(reply: string, events: Turn['events']) {
  if (reply.trim()) return
  const { done, latest, incomplete } = completedCanvasActions(events)
  if (incomplete.size && done.size)
    throw new Error('助手没有返回正文，部分操作已完成。请先核对未完成的操作，避免重复执行。')
  if (done.size) return
  for (const event of latest.values()) {
    if (event.status !== 'done') continue
    if (event.question || event.pendingGeneration || event.promptPreview || event.dramaMissingProjectId || event.scriptReceipt || event.dramaTaskId ||
        !incomplete.size && noWrite(event) ||
        event.shotBlockingPlan || event.cardNameRequested || deliveredCanvasFile(event) ||
        event.toolName === 'oxlyc_install_canvas_skill' ||
        event.toolName === 'oxlyc_canvas_control' && !/^(?:查看|读取)/u.test(event.label) ||
        event.toolName === 'oxlyc_scene_blocking' && event.label === '保存场次站位') return
  }
  if (events.some(event => event.toolName === 'oxlyc_generate' || event.pendingGeneration))
    throw new Error('助手没有返回正文，生成结果也未确认。请先查询原任务进度，避免重复生成。')
  if ([...latest.values()].some(event => event.status === 'error' || event.status === 'cancelled' || event.toolName === 'oxlyc_edit_canvas'))
    throw new Error('助手没有返回正文。请查看本轮未完成的操作，核对后再继续。')
  throw new Error('助手没有返回正文或操作结果。请重发原消息，或切换模型后重试。')
}

/** Only evidence from the current turn counts. A repeated start must not undo a completed receipt. */
export function completedCanvasActions(events: Turn['events'], canvasId?: string) {
  const latest = new Map<string, CanvasChatActivity>()
  for (const event of events) {
    if (event.status !== 'running' || !latest.has(event.id)) latest.set(event.id, event)
  }
  const done = new Set<Action>()
  const targets = { created: new Set<string>(), edited: new Set<string>(), generated: new Set<string>(), deleted: new Set<string>() }
  const resolved = { edited: new Set<string>(), deleted: new Set<string>() }
  const incomplete = new Set<Action>()
  const unchanged = new Map<Action, string>()
  const confirm = (action: Action) => {
    done.add(action)
    incomplete.delete(action)
  }
  let legacyDeleted = 0
  for (const e of latest.values()) {
    const action = actionFor(e)
    if (e.status !== 'done' || e.kind === 'question') {
      if (action && !e.kind) incomplete.add(action)
      continue
    }
    if (e.kind === 'notice') {
      if (e.toolName === 'canvas.feedbackCard' && e.message?.startsWith('新图已加入')) done.add('published')
      continue
    }
    if (noWrite(e)) {
      if (action && e.message) unchanged.set(action, e.message)
      continue
    }
    if (/等待(?:回答|选择|确认)|未执行/u.test(e.message ?? '')) continue
    const target = (key: keyof typeof targets, canvas: string, id: string) => {
      targets[key].add(JSON.stringify([canvas, id]))
      if ((key === 'edited' || key === 'deleted') && (!canvasId || canvas === canvasId)) resolved[key].add(id)
    }
    if (e.mutation?.state === 'applied') {
      const mutation = e.mutation
      for (const key of ['created', 'edited', 'deleted'] as const) {
        const ids = mutation[key]
        if (!ids?.length) continue
        confirm(key)
        for (const id of ids) target(key, mutation.canvasId, id)
      }
      if (mutation.layout) confirm('layout')
      if (mutation.disconnected) confirm('disconnected')
      continue
    }
    const record = (action: keyof typeof targets) => {
      confirm(action)
      if (action === 'generated' && e.resultIds?.length) {
        for (const result of e.resultIds) targets.generated.add(result)
        return
      }
      for (const ref of e.references ?? []) {
        if (ref.kind !== 'node' || !ref.id) continue
        target(action, ref.canvasId, ref.id)
      }
    }
    switch (e.toolName) {
      case 'oxlyc_generation_task':
      case 'oxlyc_generate':
        if (e.references?.some(ref => ref.kind === 'node' && ref.id)) {
          record('generated')
          record('created')
        }
        break
      case 'oxlyc_scene_canvas': case 'oxlyc_scene_blocking':
        if (e.label.startsWith('放置')) {
          record('created')
          confirm('layout')
        }
        break
      case 'oxlyc_delete_nodes':
        // Without historical target ids two receipts may describe the same deletion.
        legacyDeleted = Math.max(legacyDeleted, Number(/已删除\s*(\d+)\s*个节点/u.exec(e.message ?? '')?.[1] ?? 0))
        confirm('deleted')
        break
      case 'oxlyc_asset_prompt_rewrite':
        if (e.cardPromptSaved) confirm('prompt')
        break
      case 'oxlyc_drama_analysis':
        if (e.dramaPublished) done.add('published')
        break
      case 'canvas.publishImage':
        done.add('published')
        if (e.message === '已核实定稿') done.add('final')
        break
      default:
        if (action === 'created' || action === 'edited') record(action)
        else if (action) confirm(action)
    }
  }
  const counts: Partial<Record<Action, number>> = {
    edited: targets.edited.size, created: targets.created.size, generated: targets.generated.size,
    deleted: Math.max(legacyDeleted, targets.deleted.size),
  }
  return { done, latest, counts, resolved, incomplete, unchanged }
}

// Limit this check to explicit application effects. A prompt, storyboard or script in chat needs no write.
function effects(text: string, implicitNode = false) {
  const found = new Set<Action>()
  const node = implicitNode || /节点|画布|(?:选中|所选|选定)(?:的)?(?:内容|对象)?[。!！\s]*$|\bnodes?\b|\bcanvas\b/iu.test(text)
  const words = /提示词|原词|正文|文案|\bprompt\b/iu.test(text)
  const card = /资产卡|资产库|全剧资产/u.test(text)
  const save = /保存|写入|写回|填入|填进|填到|存入|更新到|应用到|同步到|\bsave[ds]?\b/iu.test(text)
  if (/(?:设|选|作|定|改|换)为(?:新|正式)?定稿|已定稿|定稿成功|^定稿[了吧。!]*$/u.test(text)) found.add('final')
  if (words && /暂存|候选提示词|写词候选|提示词候选/u.test(text)) return found
  if (card && words && save) found.add('prompt')
  else if (/入库|(?:替换|覆盖|换掉).{0,9}资产|资产库?.{0,5}已替换|(?:加入|放到|放入|放进|加到|存到|添加到|保存到|写入|放回|存入).{0,14}(?:资产库|候选图)/u.test(text)) found.add('published')
  else if (save && (node || words)) found.add('edited')
  const disconnect = /(?:断开|断掉|移除|删掉|解除|删除).{0,12}(?:连线|连接)|\bdisconnect(?:ed)?\b/iu.test(text)
  if (disconnect) found.add('disconnected')
  if (!disconnect && /删除|删掉|移除|清除|\bdelete[ds]?\b/iu.test(text)) {
    if (/子项目/u.test(text)) found.add('deletedScenes')
    else if (node) found.add('deleted')
  }
  if (node && /创建|新建|复制(?!.*(?:内容|文本|标题|提示词|剪贴板))|建立|新增|铺设|铺到|铺成|生成(?:图片|视频|文本)?节点|添加.{0,6}节点|\b(?:create|duplicate)[ds]?\b/iu.test(text)) found.add('created')
  if (node && /整理|重排|排列|排版|调整布局|重新布局|布局完成|对齐|\b(?:arrange[ds]?|layout)\b/iu.test(text)) found.add('layout')
  if (!disconnect && node && /连接|已连线|连上|接上|(?:添加|创建|重新|完成)连线|\bconnect(?:ed)?\b/iu.test(text)) found.add('connected')
  if (node && /修改|改好|改一下|更新|改成|改为|替换|改名|重命名|\b(?:edit|update)d?\b/iu.test(text)) found.add('edited')
  if (!/提示词|分镜表|方案|文案|脚本|草稿|代码|草案|prompt/iu.test(text) &&
    /出图|生图|生成(?:了)?\s*(?:[一二两三四五六七八九十\d]+)?\s*(?:张|幅|段|个|条)?\s*(?:图片?|视频|音频|海报|成片|素材)(?!片?节点)|(?:图片?|视频|音频|成片|素材)已(?:经)?生成|生成成功|生成完成|^生成[吧啊。!]*$|\bgenerat(?:e|ed)\b.{0,16}\b(?:image|video)\b/iu.test(text)) found.add('generated')
  return found
}

const observation = /为什么|为何|怎么|如何|教程|举例|示例|聊天记录|回顾|查询|翻译|复述|原样输出|是否|了吗|有没有|只(?:写|给|在聊天)|不要(?:保存|写回|执行)|\b(?:how|why|translate|example)\b/iu
const creative = /(?:写|创作|编).{0,28}(?:诗|台词|故事|歌词|文案|剧本|说明书|小说)|\b(?:poem|story|lyrics)\b/iu
const writeDestination = /(?:放(?:进|入|到)|写(?:进|入|回)|保存(?:到)?|填(?:到|入)).{0,12}(?:节点|画布|资产库|资产卡)|(?:新建|创建).{0,8}节点.{0,10}(?:写|填|放)/u
function isObservation(text: string) {
  if (observation.test(text) || creative.test(text) && !writeDestination.test(text)) return true
  // A question mark also occurs in ordinary polite commands.
  return /[?？]/u.test(text) && !/(?:能否|能不能|可不可以|可以|请|帮我|麻烦|给我|好吗)|\b(?:could|would|can) you\b/iu.test(text)
}
const nonClaim = /[?？]|(?:没有|尚未|无法|未能|未完成|失败|未成功|不成功|还没|取消|受阻|等待|未确认|未收到|未核实|不能|不代表|不确定|仅供|如果|例如|此前|之前|上次|上轮|昨天|历史|原话|你说|你提到|准备|下一步|可以|需要|建议|计划|确认后|未改|未删|不删|不改)|\b(?:not|never|failed|previously|earlier)\b/iu
const assertion = /^(?:我|本轮|这次|刚才|现在|好的[,，]|好[,，]|都|全部|已经|均|已|为你|帮你|成功){0,5}(?:已|成功)|^.{1,28}(?:已(?:经)?(?:被|经由)?(?:保存|写入|写回|定稿|设为|选为|加入|删除|创建|更新|生成|入库|整理|重排|连接)|(?:生成|入库|定稿|写入|保存|删除|创建|整理|排版)成功)|^(?:i (?:have |successfully )?)?(?:saved|generated|created|deleted|updated|arranged|connected)\b/iu
const simple = /^(?:本轮|这次|我|已经|已|帮你|为你|全部|都|按要求|成功)*(?:完成|搞定|做好|处理完|整理好|生成好)(?:了|啦)?[。!！.]*$/u
const shortAction = /^(?:我|本轮|这次)?已(?:经)?(?:帮你|为你)?(?:保存|写入|写回|删除|创建|整理|生成)了?[。!！.]*$/u

function targetCount(text: string, action: Action) {
  const clauses = text.split(/[，,。；;\n]|然后|并且?|接着|再/u)
  const subject = clauses.length > 1 ? clauses.find(part => effects(part).has(action)) : text
  const compact = (subject ?? text).replace(/\s+/gu, '')
  const match = action === 'generated'
    ? /(?:生成|出图|生图)(?:了)?([一二两三四五六七八九十\d]+)(?:张|幅|段|个|条)(?:图片?|视频|音频|海报|成片|素材)/u.exec(compact)
    : /(?<![第一二两三四五六七八九十\d])([一二两三四五六七八九十\d]+)个(?:选中(?:的)?|文本|文字|图片|视频|画布|图像|音频)*节点/u.exec(compact)
  if (!match) return
  const raw = match[1].replace('两', '二')
  if (/^\d{1,5}$/u.test(raw)) return Number(raw)
  const digits = '零一二三四五六七八九'
  if (raw.length === 1 && digits.includes(raw)) return digits.indexOf(raw)
  const tens = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/u.exec(raw)
  if (tens) return (tens[1] ? digits.indexOf(tens[1]) : 1) * 10 + digits.indexOf(tens[2])
}

/** Guard short completion statements, leaving questions, history and creative text as written.
 * Detailed verification of card versions and delivered files belongs to their owning operations. */
export function verifiedTaskReply({ request, reply, events, selectedNodeIds, canvasId }: Turn): string {
  // An explicit exclusion is not another requested operation in a compound task.
  const task = request.trim().slice(0, 500).replace(/(?:^|[，,。；;\n])\s*(?:请|先|暂时)?(?:不要|别|不用|不必|无需|禁止|不需要)[^，,。；;\n]*/gu, '')
  const jobs = events.filter(e => !e.kind && (e.toolName === 'oxlyc_generate' || e.toolName === 'oxlyc_generation_task'))
  const unfinished = jobs.at(-1)?.pendingGeneration && !jobs.some(e => e.references?.length)
  const instruction = task.trim().replace(/^关于“[^\r\n]{1,600}”：/u, '').trim()
  if (!reply || !unfinished && isObservation(instruction) && !events.some(noWrite)) return reply
  const requested = effects(instruction)
  if (unfinished) requested.add('generated')
  if (!requested.size) return reply
  const { done, counts, resolved, incomplete, unchanged } = completedCanvasActions(events, canvasId)
  const selection = selectedNodeIds?.length && /(?:选中|所选|选定|这些|这几个)(?:的)?(?:(?:文本|图片|视频|画布|音频|文字)?节点|[。!！\s]*$)/u.test(task)
    ? [...new Set(selectedNodeIds)] : []
  let fence = ''
  return reply.split('\n').map(line => {
    const mark = /^\s*(\x60{3,}|~{3,})/u.exec(line)?.[1]
    if (mark) {
      if (!fence) fence = mark
      else if (mark.startsWith(fence)) fence = ''
      return line
    }
    if (fence || /^(?: {4}|\t|\s*[>「“"『])/u.test(line)) return line
    return line.split(/(?<=[。！？!；;])/u).map(sentence => {
      const headline = sentence.split(/[：:]/u, 1)[0]
      const value = headline.replace(/\x60[^\x60]*\x60/gu, '').replace(/^\s*(?:[-*+] |\d+[.)、] )?/u, '').replace(/\*\*/gu, '').trim()
      const lead = value.split(/[,，](?=(?:你可以|可以继续|如需|如果|接下来|下一步))/u, 1)[0]
      if (!value || value.length > 180 || nonClaim.test(lead) || /未修改|未移动|没有修改|^(?:我|已|经|仅|只|先|本次|本轮|为你)*预览/u.test(lead)) return sentence
      const bare = simple.test(value) || shortAction.test(value) || /^(?:完成了?|好了|(?:已|已经)?(?:修改|删除|创建|更新|复制|整理|保存)(?:完成|成功)|done|completed)[。!！.]*$/iu.test(value)
      if (!bare && !assertion.test(value) && !/节点.{0,30}(?:删掉|删除|改好|更新|创建)了[。!！.]*$/u.test(value)) return sentence
      const claimed = bare ? new Set(requested) : effects(lead)
      // The reply may use a name or pronoun instead of repeating “节点”.
      if (!claimed.size && lead.length <= 48) {
        for (const action of effects(lead, true)) if (requested.has(action)) claimed.add(action)
      }
      // Node creation can also deliver its prompt in the same operation.
      if (claimed.has('created') && done.has('created') && !requested.has('edited')) claimed.delete('edited')
      if (claimed.has('edited') && requested.has('prompt') && !/节点|画布/u.test(value)) {
        claimed.delete('edited')
        claimed.add('prompt')
      }
      const unsupported = [...claimed].filter(action => !done.has(action))
      const partial = [...claimed].flatMap(action => {
        let actual = counts[action]
        if (!done.has(action)) return []
        const unresolved = incomplete.has(action) || action === 'generated' && jobs.at(-1)?.pendingGeneration
          ? ['「' + actions[action] + '」已有部分回执，仍有操作未确认完成，请先核对结果。'] : []
        if (actual === undefined) return unresolved
        const targetsSelection = selection.length > 0 && (action === 'edited' || action === 'deleted')
        if (targetsSelection) actual = selection.filter(id => resolved[action].has(id)).length
        const count = targetCount(lead, action) ?? (requested.has(action) ? targetCount(task, action) : undefined) ??
          (targetsSelection ? selection.length : undefined)
        if (!count || actual >= count || count === 1 && !targetsSelection) return unresolved
        if (count === 1) return ['未收到与选中节点对应的「' + actions[action] + '」回执，请先核对目标。']
        return [actual ? '「' + actions[action] + '」仅核实了 ' + actual + ' 项，无法确认全部 ' + count + ' 项均已完成。'
          : '未收到足以核实「' + actions[action] + '」全部 ' + count + ' 项的回执。']
      })
      const rest = sentence.slice(headline.length + 1)
      if (!unsupported.length) {
        if (!partial.length) return sentence
        return partial.join('') + (claimed.has('generated') ? '请先核对画布任务，避免重复生成。' : '') + (rest ? '\n\n' + rest : '')
      }
      if (claimed.size === 1 && unchanged.has(unsupported[0]) && !incomplete.has(unsupported[0])) {
        return unchanged.get(unsupported[0]) + (rest ? '\n\n' + rest : '')
      }
      if (unfinished && unsupported.includes('generated') && unsupported.length === 1) {
        return '原任务还没有画布交付回执。请查询原任务进度，避免重复生成。' + (rest ? '\n\n' + rest : '')
      }
      const detail = unsupported.includes('generated') ? '请先核对画布任务，避免重复生成。' : ''
      const verified = [...claimed].filter(action => done.has(action))
      const confirmed = partial.length ? partial.join('') : verified.length ? '已核实「' + verified.map(key => actions[key]).join('、') + '」。' : ''
      return confirmed + '本轮未收到「' + unsupported.map(key => actions[key]).join('、') + '」的完成回执，暂时无法确认结果。' +
        detail + (rest ? '\n\n' + rest : '')
    }).join('')
  }).join('\n')
}
