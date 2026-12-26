import { expect, it } from 'vitest'
import { workspaceTask } from '../../../../electron/shared/canvasWorkspace'
import { canvasRequestTarget } from '../../../../electron/shared/canvasAssistantQueue'
import { parseCanvasDialogue } from '../../../../electron/shared/canvasDialogue'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { conversationScope } from './canvasConversationScope'
import { canvasDialogue, conversationContext, directCanvasHistory } from './directCanvasHistory'
import { createCanvasTurnEvidence } from './canvasTurnEvidence'
import { referencedChatDraft } from './independentDraft'

const scope = (text: string, history: Message[] = []) => conversationScope({
  text, canvasId: 'one', previousCanvasId: 'two', hasSelection: true, history: conversationContext(history, text, 'local'),
})
const pair = (content: string, answer = '上轮完成稿', patch: Partial<Message> = {}): Message[] => [
  { id: 'u', role: 'user', content, canvasRequest: { canvasId: 'one', independent: true, directVendorKey: 'local' } },
  { id: 'a', role: 'assistant', status: 'done', content: answer, ...patch },
]

it.each([
  ['写一首关于西湖的诗', '换成五言'], ['给我写一段雨夜场景文案', '再来一个版本'],
  ['帮我写一个关于森林的故事', '短一点'], ['帮我写一个关于森林的故事', '继续'],
  ['总结下面的内容：今天下雨，明天晴天。', '再短一点'], ['写一首诗', '连贯一点'],
  ['请记住我叫小明', '我叫什么？'], ['我叫小明', '你还记得我的名字吗？'],
  ['请记住我养的猫叫布丁', '我的猫叫什么？'], ['记住我的代号是风', '代号是什么？'],
  ['帮我写一段视频提示词', '镜头慢一点，画面不要太暗'], ['写一个故事', '让画面更有电影感'],
  ['写一个故事', '角色名字改为小光，第二段删掉'],
  ['你好呀', '你叫什么名字？'], ['1+1等于几', '为什么？'], ['Write a poem', 'Make it shorter'],
])('keeps text-only context and no workspace for %s → %s', (first, next) => {
  expect(scope(first).independent).toBeTruthy()
  const history = pair(first)
  expect(scope(next, history).independent?.instruction).toBe(next)
  expect(workspaceTask(first)).toBe(false)
  expect(workspaceTask(next)).toBe(false)
  expect(directCanvasHistory(history, 'one', true).map(row => row.content)).toEqual([first, '上轮完成稿'])
})

it('does not turn a chat into a tool grant and keeps explicit canvas and workspace requests actionable', () => {
  const history = pair('写一首诗')
  for (const text of ['把这首诗写入选中的节点', '删除选中的节点', '看看这张图', '生成一张图片', '查一下当前画布', '帮我整理画布', '我刚才说了什么？',
    '镜头慢点，然后生成视频', '选中的节点让画面更有电影感', '镜头往后拉一点并写回节点'])
    expect(scope(text, history).independent, text).toBeUndefined()
  for (const text of ['帮我把诗导出成文件', '继续打包', '统计一下数据', '按要求修改 Skill']) expect(workspaceTask(text)).toBe(true)
  expect(directCanvasHistory(history, 'one')).toEqual([])
  expect(directCanvasHistory(history, 'two', true)).toEqual([])
  const record = canvasRequestTarget({ role: 'user', canvasRequest: { ...history[0].canvasRequest, token: 'secret' } })
  expect(record.canvasRequest).toEqual(history[0].canvasRequest)
  const other = pair('另一服务的文本')
  other[0].canvasRequest!.directVendorKey = 'other'
  expect(conversationContext([...history, ...other], '继续', 'local')).toEqual([])
  expect(conversationContext([...other, ...history], '继续', 'local')).toEqual(history)
  expect(conversationContext(history, '不要参考之前的对话，写首诗', 'local')).toEqual([])
  const fresh = pair('换个话题，写个新故事')
  expect(conversationContext([...history, ...fresh], '继续', 'local')).toEqual(fresh)
})

it('a notice about a recovered session does not break the next follow-up', () => {
  const history = pair('写首诗', '西湖', { canvasActivity: [
    { id: 'n', kind: 'notice', label: '从聊天记录补充上文', toolName: 'canvas.context', status: 'done' },
  ] })
  expect(scope('继续', history).independent).toBeTruthy()
  expect(canvasDialogue(history, 'one', true)).toEqual([{ user: '写首诗', assistant: '西湖' }])
  const write = '把上面这首诗写进选中的节点'
  expect(referencedChatDraft(write, history, 'one')).toBe('西湖')
  history[1].canvasActivity![0].status = 'error'
  expect(referencedChatDraft(write, history, 'one')).toBeUndefined()
})

it('retains a stated preference inside a long writing task while preserving the latest version', () => {
  const history = [...pair('请记住我叫小明', '知道了'), ...Array.from({ length: 25 }, (_, i) => pair('继续', '版本' + i)).flat()]
  const result = directCanvasHistory(history, 'one', true)
  expect(result).toHaveLength(28)
  expect(result[0].content).toContain('小明')
  expect(result.at(-1)?.content).toBe('版本24')
  const boundary = [...history, ...pair('换个话题，写首诗', '月光')]
  expect(canvasDialogue(boundary, 'one', true)).toEqual([{ user: '换个话题，写首诗', assistant: '月光' }])
  const reading = pair('看看这个节点', '锁定中')
  delete reading[0].canvasRequest!.independent
  expect(scope('为什么？', reading).independent).toBeUndefined()
  expect(directCanvasHistory(reading, 'one').at(-1)?.content).toBe('锁定中')
})

it('skips interrupted plain chat without copying partial answers, commands or stale permissions', () => {
  const history = pair('写诗', '月光')
  for (const patch of [{ status: 'error' }, { status: 'cancelled' }, { truncated: true }] as Partial<Message>[]) {
    const broken = [...history, ...pair('继续', '半稿', patch)]
    expect(scope('继续', broken).independent).toBeTruthy()
    expect(canvasDialogue(broken, 'one', true)).toEqual([{ user: '写诗', assistant: '月光' }])
  }
  for (const patch of [{ status: undefined }, { status: 'pending' }, { content: '<tool_call>do</tool_call>' },
    { canvasActivity: [{ id: 'a', toolName: 'edit', status: 'error' }] }] as Partial<Message>[])
    expect(canvasDialogue([...history, ...pair('继续', '非正文', patch)], 'one', true)).toEqual([])
  const pairs = canvasDialogue(pair('原文'.repeat(14000), '首' + '稿'.repeat(13000) + '尾'), 'one', true, 8000, 3)
  expect(parseCanvasDialogue(pairs)[0].assistant).toMatch(/^首.*中间省略.*尾$/u)
})

it('attributes old and in-flight receipts to the original request, even when a steer resolves late', () => {
  const input = '删除选中的节点'
  const evidence = createCanvasTurnEvidence('one', input, ['a'])
  const receipt = { id: 'op', toolName: 'oxlyc_delete_nodes', label: '删除节点', status: 'done' as const }
  evidence.record(receipt)
  evidence.record({ ...receipt, id: 'late', status: 'running' })
  const advance = evidence.prepare(input)
  evidence.record({ ...receipt, id: 'late' })
  expect(evidence.events()).toHaveLength(2)
  advance()
  expect(evidence.verify('已完成。')).toContain('未收到')
  evidence.record({ ...receipt, id: 'late' })
  expect(evidence.events()).toEqual([])
  const unacknowledged = evidence.prepare('其他要求')
  evidence.record({ ...receipt, id: 'new' })
  expect(evidence.events().map(a => a.id)).toEqual(['new'])
  unacknowledged()
  expect(evidence.events().map(a => a.id)).toEqual(['new'])
})
