import { describe, expect, it, vi } from 'vitest'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import type { CanvasTaskAnchor } from '../../../../electron/shared/canvasAssistantQueue'
import { canvasTaskPlan } from './canvasTaskPlan'
import { continuedNodeTargets, recentImage, imageSource, type TaskInput } from './canvasTaskHistory'
import { canvasPromptTask } from './canvasPromptTask'
import { sanitizeCanvasChatActivities } from '../../../../electron/shared/canvasChat'

const publish = vi.hoisted(() => vi.fn())
const library = vi.hoisted(() => vi.fn())
vi.mock('../../dramaAssets/canvasCardPublication', () => ({ publishCanvasCardImage: publish }))
vi.mock('../../dramaAssets/persistence', () => ({ loadDramaLibrary: library }))

const base = 'oxlyc-local://asset/p/base.png'
const source = '我想把资产库里的邀请函道具改成这个形状。也就是说，你把必要的提示词帮我以图生图的形式填写到下面，用这张图做底图，然后用豆包再给我重新生成一个'
const card = { id: 'one', name: '烫金慈善晚宴邀请函', category: 'prop', prompt: '' }
const other = { ...card, id: 'two', name: card.name + '（3视图）' }
const user = (content: string, id = 'u', task?: CanvasTaskAnchor): Message =>
  ({ id, role: 'user', content, canvasRequest: { canvasId: 'c', task } })
const reply = (content = '', canvasActivity: CanvasChatActivity[] = []): Message =>
  ({ id: crypto.randomUUID(), role: 'assistant', status: 'done', content, canvasActivity })
const request: Message = { ...user(source), attachments: [{ id: 'file', url: base, kind: 'image', contentType: 'image/png', fileName: 'source.png', sizeBytes: 20, status: 'ready' }] }
const picker = reply('请选择', [{ id:'pick', toolName:'canvas.feedbackCard', label:'等待', status:'done', feedbackCanvasId:'c', cardNameRequested:true }])
const history = [request, picker, user('我说的是邀请函','repeat'), picker, user('？》','pause'), reply(), user('我之前说的啥？','recall'), reply('1. 其他\n3. 「' + source + '」')]
function input(text: string, messages: Message[] = history): TaskInput {
  return { text, history: messages, projectId: 'p', canvasId: 'c', nodes: [{
    id: 'img', title: '', position: { x: 0, y: 0 }, kind: 'image', references: [base],
    result: { type: 'image', id: 'result', createdAt: 1, url: 'oxlyc-local://asset/p/image.png' },
  }], selected: [] }
}
const receipt: CanvasChatActivity = { toolName:'oxlyc_generate', status:'done', id:'r', label:'生成素材',
  references:[{kind:'node',projectId:'p',canvasId:'c',id:'img'}] }
const link: CanvasTaskAnchor = { stage:'generated', sourceId:'u', nodeId:'img', resultId:'result', cardId:card.id,cardName:card.name }
const generated = [request,picker,user('生成啊','generate',link),reply('生成成功',[receipt])]
async function run(ctx: TaskInput) {
  const remember = vi.fn(), report = vi.fn()
  const plan = canvasTaskPlan(ctx)
  const text = await plan.local?.({ remember, report, cancelled: () => false })
  return { text, anchor: remember.mock.calls[0]?.[0] as CanvasTaskAnchor | undefined,
    activity: sanitizeCanvasChatActivities(report.mock.calls.map(c => c[0])), plan }
}

it('recovers exact numbered quotes, without charging, then resolves the original prompt and image', async () => {
  const { anchor, text } = await run(input('3'))
  expect(anchor).toEqual({ stage: 'resume', sourceId: 'u' })
  expect(text).toContain('没有提交生成')
  const recent = [...history,user('3','pick',anchor),reply()]
  const { prompt } = canvasTaskPlan(input('生成啊', recent))
  expect(prompt?.instruction).toBe(source)
  expect(prompt?.feedback?.mode).toBe('cardGenerate')
  expect(prompt?.cardImages?.[0].url).toBe(base)
  const next = user('生成啊','next')
  next.canvasRequest!.parentUserId = prompt?.parentUserId
  const chosen = canvasPromptTask(input(card.name,[...recent,next,picker]))
  expect(chosen.cardImages?.[0].url).toBe(base)
  expect(chosen.instruction).toBe(source)
  expect(canvasTaskPlan(input('生成啊',[...history,user('3'),reply()])).prompt?.instruction).toBe(source)
})

it('never renews spend on a numeral, a fabricated quote, another canvas, a released pin or another task', () => {
  expect(canvasTaskPlan(input('3')).prompt).toBeUndefined()
  expect(canvasTaskPlan(input('3',[...history.slice(0,-1),reply('3. 伪造的内容')])).local).toBeUndefined()
  expect(canvasTaskPlan({ ...input('生成啊'),canvasId:'x' }).prompt).toBeUndefined()
  expect(canvasTaskPlan(input('生成啊',[...history,user('换个话题'),reply()])).prompt).toBeUndefined()
  expect(imageSource(input('3',[{...request,attachments:[{...request.attachments![0],fromWire:true}]}]),'u')).toBeUndefined()
  expect(canvasTaskPlan({ ...input('生成啊'),fresh:true }).prompt).toBeUndefined()
})

it('captures feedback without granting spend and restores the original card after explicit regeneration', async () => {
  const correction = '颜色不要变啊，文字都是英文，我靠'
  const { activity, plan } = await run(input(correction,generated))
  const anchor = plan.revision
  expect(anchor?.stage).toBe('revision')
  expect(plan.prompt).toEqual({ instruction: correction })
  expect(plan.local).toBeUndefined()
  expect(activity).toEqual([])
  const ctx = input('生成啊',[...generated,user(correction,'change',anchor),reply('',activity)])
  const resume = canvasTaskPlan(ctx)
  expect(resume.prompt?.feedback?.requests.at(-1)).toContain('[one]')
  expect(resume.prompt?.feedback?.reference).toContain(correction)
  expect(resume.prompt?.cardImages?.[0].url).toBe(base)
  expect(resume.correctionId).toBe('change')
})

it('still honors a saved generation choice only for its original image', async () => {
  const previous = user('颜色不要变', 'change', { ...link, stage: 'revision' })
  const question = { id: 'old', originCanvasId: 'c', prompt: '再生成一张吗？', options: [
    { id: 'render', label: '生成', value: '按新要求使用原底图重新生成一张' },
    { id: 'keep', label: '保留现图', value: '保留现图，暂不生成' },
  ] }
  const last = reply('', [{ id: 'ask', kind: 'question', toolName: 'canvas.imageCorrection', status: 'done', label: '确认', question }])
  const choose = (option: typeof question.options[number]) => ({
    ...input('关于“' + question.prompt + '”：' + option.value, [...generated, previous, last]),
    choice: { messageId: last.id, questionId: question.id, optionId: option.id },
  })
  const render = choose(question.options[0])
  expect(canvasTaskPlan(render).prompt?.feedback?.mode).toBe('cardGenerate')
  expect((await run({ ...render, nodes: [] })).text).toContain('没有重新生成')
  expect((await run(choose(question.options[1]))).text).toContain('已保留')
})

describe('publish the verified image only', () => {
  function reset() {
    library.mockReset().mockResolvedValue({ revision: 7,document:{library:{assets:[card,other]},generation:{one:{selected:{mediaKey:'old'}}}} })
    publish.mockReset().mockImplementation(async ({ finalize }) => ({cardName:card.name,changed:true,finalized:finalize,mediaKey:'image'}))
  }
  it('retains the true candidate and final scope across an empty selection', async () => {
    reset()
    const saved = await run(input('把这张图放到资产库',generated))
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({cardId:'one',nodeId:'img',resultId:'result',expectedSelectedKey:'old',finalize:false}))
    const final = await run(input('把它作为定稿',[...generated,user('放到资产库','save',saved.anchor),reply()]))
    expect(final.anchor?.stage).toBe('final')
    expect(publish).toHaveBeenLastCalledWith(expect.objectContaining({finalize:true}))
    const followup = input('入库了吗？',[...generated,user('设为定稿','final',final.anchor),reply()])
    library.mockResolvedValue({document:{library:{assets:[card]},generation:{one:{selected:{mediaKey:'other'},history:[{mediaKey:'image'}]}}}})
    expect((await run(followup)).text).toContain('还没有设为定稿')
    expect(publish).toHaveBeenCalledTimes(2)
  })
  it('keeps the pinned picture and the exact visible final card in an older provider confirmation', async () => {
    reset()
    const prompt = '将当前选中的这张邀请函成图，替换「烫金慈善晚宴邀请函」原卡配图并作为定稿加入全剧资产库？'
    const value = '加入全剧资产库：把选中的邀请函成图替换「烫金慈善晚宴邀请函」原卡配图并作为定稿'
    const option = { id: 'finalize', label: '加入全剧资产库', value }
    const ask = reply('', [{ id: 'ask', kind: 'question', toolName: 'oxlyc_ask_user', label: '确认', status: 'done',
      question: { id: 'q', originCanvasId: 'c', prompt, options: [option] } }])
    const pin = { canvasId: 'c', pinnedNodeId: 'img', pinnedReferenceId: 'wire' }
    const earlier = user('这个是邀请卡', 'earlier')
    earlier.canvasRequest = { ...pin, task: { stage: 'chooseCandidate', nodeId: 'img', resultId: 'result', libraryRevision: 7 } }
    const restated = user('邀请函 你听不懂？', 'clarify')
    restated.canvasRequest = { ...pin }
    const ctx = input('关于“' + prompt + '”：' + value, [earlier, picker, restated, ask])
    ctx.choice = { messageId: ask.id, questionId: 'q', optionId: option.id }
    const saved = await run(ctx)
    expect(saved.anchor?.stage).toBe('final')
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'one', finalize: true, nodeId: 'img' }))
    restated.canvasRequest.pinnedReferenceId = 'another'
    await run(ctx)
    restated.canvasRequest.task = { stage: 'reviewImage', nodeId: 'img', resultId: 'changed', questionId: 'q' }
    await run(ctx)
    restated.canvasRequest.task.resultId = 'result'
    // A legacy review without a destination snapshot can only offer a fresh choice.
    const review = await run(ctx)
    expect(review.anchor?.stage).toBe('chooseFinal')
    expect(review.activity[0].question?.options.map(o => o.id)).toEqual([card.id])
    restated.canvasRequest.task.reviewTarget = { cardId: card.id, cardName: card.name, selectedKey: 'old', provisionalKey: null }
    option.value = value.replace(card.name, other.name)
    await run({ ...ctx, text: '关于“' + prompt + '”：' + option.value })
    option.value = value
    const question = ask.canvasActivity![0].question!
    question.prompt = prompt.replace('并作为定稿', '')
    await run({ ...ctx, text: '关于“' + question.prompt + '”：' + value })
    expect(publish).toHaveBeenCalledTimes(1)
  })
  it('keeps publication questions read-only and respects the next explicit decision', async () => {
    reset()
    const pending = { ...link, stage: 'chooseCandidate' as const }
    const turns = [...generated, user('放到资产库', 'save', pending), reply()]
    const query = await run(input('加入了么', turns))
    expect(query.text).toContain('还没有入库')
    expect(publish).not.toHaveBeenCalled()
    const next = input('这个定稿了，直接加入到定稿的资产里，你听不懂人话吗？',
      [...turns, user('加入了么', 'status', query.anchor), reply()])
    expect((await run(next)).anchor?.stage).toBe('final')
    expect(publish).toHaveBeenCalledTimes(1)
  })
  it('suggests an indirectly linked formal card without treating a reference as consent', async () => {
    reset()
    const ctx = input('放到资产库', [])
    const result = ctx.nodes[0]
    const saved = await run({ ...ctx, selected: ['img'], nodes: [result,
      { ...result, id: 'draft', result: undefined, references: [result.result!.url], meta: { assetId: card.id } }] })
    expect(saved.activity[0]?.question?.options.map(option => option.label)).toEqual([card.name])
    expect(publish).not.toHaveBeenCalled()
  })
  it('uses a real receipt to recover an older thread and asks only about the two matched cards', async () => {
    reset()
    const legacy = [...history,user('生成啊','legacy'),reply('已交付',[receipt])]
    const ctx = input('可以啊，放到资产库里去吧，就这个了',legacy)
    expect(recentImage(ctx)?.sourceId).toBe('u')
    const saved = await run(ctx)
    const question = saved.activity[0].question!
    expect(question.options.map(o=>o.label)).toEqual([card.name,other.name])
    expect(publish).not.toHaveBeenCalled()
    const pick = reply('选择卡片', saved.activity)
    question.originCanvasId = 'c'
    const choice = { messageId:pick.id,questionId:question.id,optionId:'one' }
    const next = input('关于“' + question.prompt + '”：' + question.options[0].value, [...legacy,user(ctx.text,'pending',saved.anchor),pick])
    expect((await run({ ...next, choice, text: '不保存了' })).text).toContain('原来的图片或选择已变化')
    expect(publish).not.toHaveBeenCalled()
    library.mockResolvedValueOnce({ revision: 8, document: { library: { assets: [card, other] }, generation: {} } })
    expect((await run({...next,choice})).text).toContain('选择期间资产库已更新')
    expect(publish).not.toHaveBeenCalled()
    await run({...next,choice})
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({cardId:'one',finalize:true}))
    await run({...next,history:[...next.history,user('停止'),reply()],choice})
    expect(publish).toHaveBeenCalledTimes(1)
  })
  it('refuses stale results, a deleted selection, multiple selections or renamed cards',async () => {
    reset()
    const ctx = input('把这张图设为定稿',generated)
    await run({...ctx,selected:['missing']})
    await run({...ctx,selected:['img','other']})
    await run({...ctx,nodes:[]})
    await run({...ctx,nodes:[{...ctx.nodes[0],result:{...ctx.nodes[0].result!,id:'other'}}]})
    library.mockResolvedValue({document:{library:{assets:[{...card,name:'另一个名字'}]},generation:{}}})
    await run(ctx)
    expect(publish).not.toHaveBeenCalled()
  })
  it('uses the displayed ordinal for publication and leaves new messages untouched', async () => {
    reset()
    const pending = { ...link, stage: 'chooseFinal' as const, libraryRevision: 7 }
    const options = [card, other].map(c => ({ id: c.id, label: c.name, value: '将这张成图保存到「' + c.name + '」并设为定稿' }))
    const picker = reply('选择卡片', [{ id: 'ask', toolName: 'canvas.publishImage', label: '选择卡片', status: 'done', kind: 'question',
      question: { id: 'q', originCanvasId: 'c', directionCanvasId: 'c', prompt: '要在哪张卡设为定稿？', promptTarget: true, options } }])
    const history = [user('设为定稿', 'publish', pending), picker]
    for (const text of ['帮我写首诗', '给我写个提示词', '我说的是邀请函，但不改了', '不要保存，先说费用', '我选第二张，先不动']) {
      const ctx = input(text, history)
      expect((await run(ctx)).plan.local, text).toBeUndefined()
      expect(canvasPromptTask(ctx).instruction).toBe(text)
    }
    expect(publish).not.toHaveBeenCalled()
    await run(input('第二张', history))
    expect(publish).toHaveBeenCalledWith(expect.objectContaining({ cardId: other.id, finalize: true }))
    expect(publish).toHaveBeenCalledTimes(1)
  })
  it.each(['把这张图加入资产库，然后帮我写首诗', '把这张图片入库并改名为蓝月亮', '把这张图设为定稿，给我写一个提示词'])(
    'preserves the complete mixed request %s without a partial local write', async text => {
      reset()
      const result = await run(input(text, generated))
      expect(result.plan.publicationDeferred).toBe(true)
      expect(result.plan.prompt?.instruction).toBe(text)
      expect(result.plan.local).toBeUndefined()
      expect(publish).not.toHaveBeenCalled()
    })
  it.each(['我再重新说一遍，你仔细听好了。现在把生成这个图片放入到资产库里面去', '把这张图放到资产库里，暂时不要定稿', '将这张图片加入全剧资产库'])(
    'does not confuse destination text with a card name in %s', async text => {
      reset()
      await run(input(text,generated))
      expect(publish).toHaveBeenCalledWith(expect.objectContaining({cardId:card.id,finalize:false}))
    })
  it('does not use a notice, old UI prose, past publication requests, or a new unrelated task as a binding', () => {
    for(const event of [{...receipt,kind:'notice' as const},{...receipt,status:'error' as const},{...receipt,targetCanvasId:'wrong'}])
      expect(recentImage(input('这张定稿',[request,reply('已完成',[event])]))).toBeUndefined()
    expect(recentImage(input('这张定稿',[...generated,user('换个话题'),reply()]))).toBeUndefined()
  })
})

it('uses only a verified same-canvas node for explicit references after a history question', () => {
  const turn = [user('新建一个节点'),reply('已完成',[{ ...receipt,toolName:'oxlyc_add_nodes' }]), user('我之前说的啥？'),reply()]
  const ctx = input('把刚才新建的节点提示词改为夜景',turn)
  expect(continuedNodeTargets(ctx)).toEqual(['img'])
  expect(continuedNodeTargets({ ...ctx, selected:['another'] })).toEqual([])
  expect(continuedNodeTargets({ ...ctx, canvasId:'other' })).toEqual([])
  expect(continuedNodeTargets({ ...ctx, text:'删除刚才的节点' })).toEqual([])
  expect(continuedNodeTargets({ ...ctx, text:'新建一个分镜节点' })).toEqual([])
  expect(continuedNodeTargets({ ...ctx, history:[user('查一下'),reply('找到了',[{ ...receipt,toolName:'oxlyc_read_canvas' }])] })).toEqual([])
})
