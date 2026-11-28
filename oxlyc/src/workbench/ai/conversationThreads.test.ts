import { describe, expect, it, beforeEach } from 'vitest'
import type { WorkbenchAiMessage } from './workbenchAiTypes'
import {
  __resetConversationThreadsForTests,
  activateThread,
  deriveThreadTitle,
  getActiveThread,
  getActiveThreadId,
  hydrateArea,
  listThreads,
  removeThread,
  serializeArea,
  startNewThread,
  syncActiveMessages,
  updateThreadMessages,
} from './conversationThreads'

const PID = 'proj-1'
const msg = (id: string, role: WorkbenchAiMessage['role'], content: string): WorkbenchAiMessage => ({ id, role, content })

beforeEach(() => __resetConversationThreadsForTests())

describe('deriveThreadTitle', () => {
  it('跳过寒暄,取首条实质 user 文本', () => {
    expect(deriveThreadTitle([msg('1', 'user', '在吗'), msg('2', 'user', '帮我写产品开场白')])).toBe('帮我写产品开场白')
  })
  it('全是寒暄→退而取第一条 user', () => {
    expect(deriveThreadTitle([msg('1', 'user', '在吗')])).toBe('在吗')
  })
  it('超长截断到 24 字', () => {
    const long = '一'.repeat(40)
    expect(deriveThreadTitle([msg('1', 'user', long)]).length).toBe(24)
  })
})

describe('瞬时态不持久化(治切项目/防抖写截到空在途气泡)', () => {
  const amsg = (id: string, content: string, status?: WorkbenchAiMessage['status']): WorkbenchAiMessage => ({ id, role: 'assistant', content, ...(status ? { status } : {}) })

  it('空白 pending 助手气泡留在内存供首字写回，但不落盘', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '写一段开头'), amsg('a1', '', 'pending')], 100)
    expect(getActiveThread(PID, 'creation', 100).messages.map((message) => message.id)).toEqual(['u1', 'a1'])
    updateThreadMessages(PID, 'creation', getActiveThreadId(PID, 'creation', 100), 'director', (messages) =>
      messages.map((message) => message.id === 'a1' ? { ...message, content: '第一个字', status: 'streaming' } : message), 101)
    const persisted = serializeArea(PID, 'creation', 100)
    const ids = persisted.threads[0].messages.map((m) => m.id)
    expect(ids).toEqual(['u1', 'a1'])
    expect(persisted.threads[0].messages[1].content).toBe('第一个字')
  })

  it('尚未吐字的 pending 气泡仍不会落盘', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '写一段开头'), amsg('a1', '', 'pending')], 100)
    expect(serializeArea(PID, 'creation', 100).threads[0].messages.map((message) => message.id)).toEqual(['u1'])
  })

  it('有部分内容的 streaming 气泡保留(中断也留半成品)', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', 'x'), amsg('a1', '写到一半', 'streaming')], 100)
    const ids = serializeArea(PID, 'creation', 100).threads[0].messages.map((m) => m.id)
    expect(ids).toEqual(['u1', 'a1'])
  })

  it('done/cancelled/无状态助手气泡照常保留', () => {
    syncActiveMessages(PID, 'creation', [amsg('a1', '完成', 'done'), amsg('a2', '（已停止）', 'cancelled'), amsg('a3', '旧消息')], 100)
    const ids = serializeArea(PID, 'creation', 100).threads[0].messages.map((m) => m.id)
    expect(ids).toEqual(['a1', 'a2', 'a3'])
  })
})

describe('线程归档不销毁', () => {
  it('角色切走后仍可按原线程 id 写回流式结果', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '请导演处理'), msg('a1', 'assistant', '处理中')], 100, 'director')
    const directorThread = getActiveThreadId(PID, 'creation', 100, 'director')
    syncActiveMessages(PID, 'creation', [msg('u2', 'user', '美术窗口')], 110, 'art-director')
    updateThreadMessages(PID, 'creation', directorThread, 'director', (messages) =>
      messages.map((message) => message.id === 'a1' ? { ...message, content: '导演结果', status: 'done' } : message), 120)
    expect(serializeArea(PID, 'creation', 120, 'director').threads[0].messages.find((message) => message.id === 'a1')?.content).toBe('导演结果')
    expect(serializeArea(PID, 'creation', 120, 'art-director').threads[0].messages.map((message) => message.content)).toEqual(['美术窗口'])
  })

  it('新对话:当前非空线程留在列表,新建空线程为活动', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '甲对话')], 100)
    const firstId = getActiveThreadId(PID, 'creation', 100)
    startNewThread(PID, 'creation', 200)
    const secondId = getActiveThreadId(PID, 'creation', 200)
    expect(secondId).not.toBe(firstId)
    // 旧线程仍在列表(归档,没销毁)。
    const ids = listThreads(PID, 'creation', 200).map((t) => t.id)
    expect(ids).toContain(firstId)
    expect(ids).toContain(secondId)
  })

  it('当前活动为空→新对话复用,不堆叠空线程', () => {
    const before = getActiveThreadId(PID, 'creation', 100)
    startNewThread(PID, 'creation', 200)
    expect(getActiveThreadId(PID, 'creation', 200)).toBe(before)
    expect(listThreads(PID, 'creation', 200)).toHaveLength(1)
  })

  it('切回旧线程:活动切换,返回旧线程气泡', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '甲')], 100)
    const oldId = getActiveThreadId(PID, 'creation', 100)
    startNewThread(PID, 'creation', 200)
    syncActiveMessages(PID, 'creation', [msg('u2', 'user', '乙')], 210)
    const target = activateThread(PID, 'creation', oldId, 300)
    expect(target?.messages.map((m) => m.content)).toEqual(['甲'])
    expect(getActiveThreadId(PID, 'creation', 300)).toBe(oldId)
  })

  it('能删归档线程;删后活动线程不受影响', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '甲')], 100)
    const oldId = getActiveThreadId(PID, 'creation', 100)
    startNewThread(PID, 'creation', 200)
    const activeId = getActiveThreadId(PID, 'creation', 200)
    expect(removeThread(PID, 'creation', oldId, 300)).toBe(true)
    expect(listThreads(PID, 'creation', 300).map((t) => t.id)).toEqual([activeId])
  })

  it('能删活动线程:活动落到剩余线程最新一个', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '甲')], 100)
    startNewThread(PID, 'creation', 200)
    syncActiveMessages(PID, 'creation', [msg('u2', 'user', '乙')], 210)
    const activeId = getActiveThreadId(PID, 'creation', 210)
    const otherId = listThreads(PID, 'creation', 210).find((t) => t.id !== activeId)?.id as string
    expect(removeThread(PID, 'creation', activeId, 300)).toBe(true)
    expect(getActiveThreadId(PID, 'creation', 300)).toBe(otherId)
    expect(listThreads(PID, 'creation', 300)).toHaveLength(1)
  })

  it('删掉唯一活动线程→自动新建空线程当活动', () => {
    const activeId = getActiveThreadId(PID, 'creation', 100)
    expect(removeThread(PID, 'creation', activeId, 200)).toBe(true)
    expect(listThreads(PID, 'creation', 200)).toHaveLength(1)
    expect(getActiveThreadId(PID, 'creation', 200)).not.toBe(activeId)
  })

  it('删除不存在的线程返回 false', () => {
    expect(removeThread(PID, 'creation', 'no-such-id', 100)).toBe(false)
  })
})

describe('序列化 ↔ 迁灌 往返', () => {
  it('保留消息时间戳供聊天与活动按时间排序', () => {
    syncActiveMessages(PID, 'creation', [{ ...msg('u1', 'user', '甲'), createdAt: 1234 }], 100)
    const persisted = serializeArea(PID, 'creation', 100)
    expect(persisted.threads[0].messages[0].createdAt).toBe(1234)
    __resetConversationThreadsForTests()
    expect(hydrateArea(PID, 'creation', persisted, 200)[0].createdAt).toBe(1234)
  })

  it('serialize 后 hydrate 保留线程列表 + 活动 + 气泡', () => {
    syncActiveMessages(PID, 'creation', [msg('u1', 'user', '甲')], 100)
    const oldId = getActiveThreadId(PID, 'creation', 100)
    startNewThread(PID, 'creation', 200)
    syncActiveMessages(PID, 'creation', [msg('u2', 'user', '乙')], 210)
    const activeId = getActiveThreadId(PID, 'creation', 210)
    const persisted = serializeArea(PID, 'creation', 210)

    __resetConversationThreadsForTests()
    const restoredActiveMessages = hydrateArea('proj-2', 'creation', persisted, 999)
    expect(restoredActiveMessages.map((m) => m.content)).toEqual(['乙'])
    expect(getActiveThreadId('proj-2', 'creation', 999)).toBe(activeId)
    const ids = listThreads('proj-2', 'creation', 999).map((t) => t.id)
    expect(ids).toEqual(expect.arrayContaining([oldId, activeId]))
  })

  it('hydrate 空/null → 建空活动线程', () => {
    const messages = hydrateArea(PID, 'generation', null, 100)
    expect(messages).toEqual([])
    expect(listThreads(PID, 'generation', 100)).toHaveLength(1)
  })
})
