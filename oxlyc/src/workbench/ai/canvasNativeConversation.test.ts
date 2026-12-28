import { afterEach, describe, expect, it, vi } from 'vitest'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../electron/shared/canvasAssistant'
import type { CanvasSetupSnapshot } from '../../../electron/shared/canvasClientSetup'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { startCanvasAssistantTurn } from '../generationCanvas/agent/canvasAssistantTurn'
import { createCanvasQueueActions } from '../generationCanvas/components/useCanvasAssistantQueue'
import { alignDoubaoAccountThread, getActiveThread, hydrateArea, serializeArea, syncActiveMessages } from './conversationThreads'
import { normalizeToV3 } from '../../../electron/conversations/conversationsStore'
import type { PersistedConversationsV3 } from '../../desktop/bridgeSharedTypes'
import { beginCreationProjectSwitch } from '../creation/creationBackgroundTurn'
import { alignDoubaoCanvasAccount, bindDoubaoCanvasThread, flushConversationsNow, getActiveConversationId,
  getCanvasAssistantRole, initConversationPersistence, listConversations, listLegacyCanvasConversations, loadProjectConversations, markCanvasReplyRead, persistActiveProjectConversations,
  startNewConversation, switchCanvasAssistantRole, switchConversation, readCanvasMessageQueue, setCanvasConversationWire, consumeCanvasReference, updateRoleConversationMessages } from './conversationPersistence'

const api = vi.hoisted(() => ({ read: vi.fn(async (): Promise<{ ok: boolean; conversations: PersistedConversationsV3 | null }> => ({ ok: true, conversations: null })),
  write: vi.fn(async () => ({ ok: true })), seed: vi.fn() }))
const onClientSetupChanged = vi.hoisted(() => vi.fn((_callback: (state: CanvasSetupSnapshot) => void) => () => {}))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ conversations: api, nativeCanvas: { onClientSetupChanged } }) }))
vi.mock('../../api/desktopClient', () => ({ seedWorkbenchAgentSession: api.seed }))
let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); vi.clearAllMocks() })

describe('native canvas conversation isolation', () => {
  it('persists only newly settled canvas replies and acknowledges the exact active conversation', async () => {
    const project = 'unseen-results', role = CANVAS_ASSISTANT_ID
    dispose = initConversationPersistence(() => project)
    await loadProjectConversations(project)
    const id = getActiveConversationId('generation')!
    const saved = () => serializeArea(project, 'generation', 1, role).threads.find(item => item.id === id)!
    const turn = (canvasId: string, key: string, status: 'done' | 'error' | 'pending' | 'cancelled') => [
      { role: 'user' as const, id: 'u-' + key, content: '整理', canvasRequest: { canvasId } },
      { role: 'assistant' as const, id: key, content: '结果', status },
    ]
    updateRoleConversationMessages('generation', role, id, () => turn('one', 'a', 'pending'))
    expect(saved().canvasUnread).toBeUndefined()
    updateRoleConversationMessages('generation', role, id, () => turn('one', 'a', 'done'))
    expect(saved().canvasUnread).toEqual(['a'])
    startNewConversation('generation')
    updateRoleConversationMessages('generation', role, id, rows => [...rows, ...turn('two', 'b', 'error')])
    markCanvasReplyRead(project, role, id, 'b')
    expect(saved().canvasUnread).toEqual(['a', 'b'])
    updateRoleConversationMessages('generation', role, id, rows => [...rows, ...turn('one', 'c', 'done')])
    updateRoleConversationMessages('generation', role, id, rows => [...rows, ...turn('three', 'd', 'cancelled')])
    expect(saved().canvasUnread).toEqual(['b', 'c'])
    switchConversation('generation', id)
    const area = normalizeToV3({ v: 3, roles: { [role]: { generation: { activeId: id, threads: [
      { ...saved(), canvasUnread: ['a', 'b', 'c', 'd', 'u-a', 'missing', null] },
    ] } } } }, 1).roles[role].generation
    hydrateArea(project, 'generation', area, 1, role)
    const time = saved().updatedAt
    expect(saved().canvasUnread).toEqual(['b', 'c'])
    markCanvasReplyRead(project, role, id, 'b')
    expect(saved().canvasUnread).toEqual(['c'])
    expect(saved().updatedAt).toEqual(time)
    markCanvasReplyRead(project, role, id, 'c')
    updateRoleConversationMessages('generation', role, id, rows => rows.slice())
    expect(saved().canvasUnread).toBeUndefined()
    hydrateArea(project, 'generation', { activeId: id, threads: [{ ...saved(), messages: turn('one', 'old', 'done') }] }, 1, role)
    expect(saved().canvasUnread).toBeUndefined()
  })

  it('consumes only the exact draft used by a completed task, even after a chat switch or a new handoff to the same port', async () => {
    const project = 'reference-owner', role = CANVAS_ASSISTANT_ID
    dispose = initConversationPersistence(() => project)
    await loadProjectConversations(project)
    const thread = getActiveConversationId('generation')!
    const canvasId = 'garden'
    const saved = () => serializeArea(project, 'generation', 1, role).threads.find(item => item.id === thread)!
    const link = { nodeId: 'n', wireSide: 'right' as const, referenceId: 'a' }
    setCanvasConversationWire(project, role, thread, canvasId, link)
    const first = getActiveThread(project, 'generation', 1, role).canvasWires![0]
    createCanvasQueueActions(project, canvasId, role, thread).enqueue('继续', {
      pinnedNodeId: 'n', pinnedWireSide: 'right', pinnedReferenceId: 'a', selectedNodeIds: ['n'],
    })
    setCanvasConversationWire(project, role, thread, canvasId, { ...link, referenceId: 'b' })
    const replacement = getActiveThread(project, 'generation', 1, role).canvasWires![0]
    expect(consumeCanvasReference(project, role, thread, first)).toBe(false)
    expect(saved().canvasWires).toEqual([{ canvasId, ...link, referenceId: 'b' }])
    setCanvasConversationWire(project, role, thread, 'station', { nodeId: 'card', referenceId: 'held' })
    startNewConversation('generation')
    const other = getActiveConversationId('generation')!
    setCanvasConversationWire(project, role, other, canvasId, link)
    expect(consumeCanvasReference(project, role, thread, replacement)).toBe(true)
    expect(getActiveThread(project, 'generation', 1, role).canvasWires).toMatchObject([{ canvasId, ...link }])
    expect(saved().canvasWires).toEqual([{ canvasId: 'station', nodeId: 'card', referenceId: 'held' }])
    expect(saved().canvasQueue).toMatchObject([{ pinnedNodeId: 'n', pinnedReferenceId: 'a', selectedNodeIds: ['n'] }])
  })

  it('round-trips only the chosen port per canvas and chat, including a link made before the first message', async () => {
    const project = 'wire-test', role = CANVAS_ASSISTANT_ID
    dispose = initConversationPersistence(() => project)
    await loadProjectConversations(project)
    const thread = getActiveConversationId('generation')!
    const wire = { nodeId: 'document', wireSide: 'left' } as const
    const saved = () => serializeArea(project, 'generation', 1, role).threads.find(item => item.id === thread)!
    setCanvasConversationWire(project, role, thread, 'first', { ...wire, nodeId: 'old' })
    const menu = { ...wire, petMenu: true, referenceId: 'handed' } as const
    setCanvasConversationWire(project, role, thread, 'second', menu)
    setCanvasConversationWire(project, role, thread, 'first', wire)
    const wires = [{ canvasId: 'second', ...menu }, { canvasId: 'first', ...wire }]
    expect(saved().canvasWires).toEqual(wires)
    startNewConversation('generation')
    expect(getActiveConversationId('generation')).not.toBe(thread)
    expect(getActiveThread(project, 'generation', 1, role).canvasWires).toBeUndefined()
    setCanvasConversationWire(project, role, thread, 'first')
    expect(saved().canvasWires).toEqual(wires)
    switchConversation('generation', thread)
    const area = normalizeToV3({ v: 3, roles: { [role]: { generation: { activeId: thread, threads: [
      { ...saved(), canvasWires: [...wires, { ...wires[0], wireSide: 'invalid' }, { ...wires[1], petMenu: 'false', url: 'not stored' }, null] },
    ] } } } }, 1).roles[role].generation
    expect(area.threads[0].canvasWires).toEqual(wires)
    hydrateArea(project, 'generation', area, 1, role)
    setCanvasConversationWire(project, role, thread, 'first')
    expect(saved().canvasWires).toEqual([wires[0]])
    setCanvasConversationWire(project, role, thread, 'second')
    expect(saved().canvasWires).toBeUndefined()
  })

  it('pauses only pending messages for the signed-out provider, even on inactive canvases', async () => {
    const id = 'queued-before-signout'
    dispose = initConversationPersistence(() => id)
    const notify = onClientSetupChanged.mock.calls[0][0]
    await loadProjectConversations(id)
    const makeQueue = (canvasId: string, agent: 'codex' | 'workbuddy') => {
      const role = canvasNativeAssistantRoleId(canvasId, agent)
      switchCanvasAssistantRole(role)
      const thread = getActiveConversationId('generation')!
      const queue = createCanvasQueueActions(id, canvasId, role, thread)
      queue.enqueue('保留草稿附件', { selectedNodeIds: ['node'] })
      const read = () => readCanvasMessageQueue(id, role, thread)[0]
      return { queue, read }
    }
    const first = makeQueue('one', 'codex')
    const second = makeQueue('two', 'codex')
    second.queue.startEdit(second.read().id)
    const other = makeQueue('one', 'workbuddy')
    const changed = { revision: 2, action: 'logout' as const }
    notify({ revision: 2, clients: { codex: { changed } } })
    for (const { read } of [first, second]) expect(read()).toMatchObject({
      state: 'held', text: '保留草稿附件', selectedNodeIds: ['node'], error: expect.stringContaining('手动发送'),
    })
    expect(other.read().state).toBe('queued')
    first.queue.restore(first.read().id, 'queued')
    notify({ revision: 3, clients: { codex: { changed } } })
    expect(first.read().state).toBe('queued')
  })
  it('resumes legacy Doubao threads only after their native account ownership is verified', async () => {
    const projectId = 'doubao-proven-legacy', roleId = canvasNativeAssistantRoleId('main-canvas', 'doubao')
    const accountA = 'a'.repeat(64), accountB = 'b'.repeat(64)
    const legacy = ['known-a', 'known-b', 'unknown'].map((id, index) => ({ id, title: '', createdAt: index, updatedAt: index,
      messages: [{ id: 'msg-' + id, role: 'user', content: '旧会话 ' + id }],
    }))
    api.read.mockResolvedValueOnce({ ok: true, conversations: { v: 3, roles: { [roleId]: {
      creation: { activeId: null, threads: [] }, generation: { activeId: 'unknown', threads: legacy },
    } } } })
    dispose = initConversationPersistence(() => projectId)
    await loadProjectConversations(projectId)
    switchCanvasAssistantRole(roleId)
    expect(bindDoubaoCanvasThread(projectId, roleId, 'known-a', accountA)).toBe(true)
    expect(bindDoubaoCanvasThread(projectId, roleId, 'known-b', accountB)).toBe(true)
    expect(alignDoubaoCanvasAccount(projectId, roleId, accountA, accountB)).toBe('known-a')
    expect(alignDoubaoCanvasAccount(projectId, roleId, accountB, accountA)).toBe('known-b')
    expect(alignDoubaoCanvasAccount(projectId, roleId, accountA, accountB)).toBe('known-a')
    expect(listConversations('generation')).toHaveLength(3)
    expect(listConversations('generation').find(thread => thread.id === 'unknown')?.doubaoAccountKey).toBeUndefined()
    expect(useGenerationCanvasStore.getState().generationAiMessages[0]?.content).toBe('旧会话 known-a')
  })

  it('restores each Doubao account thread and preserves other accounts, old blank chats, and queues across disk reload', async () => {
    const projectId = 'doubao-account-history', canvasId = 'scene-one'
    const roleId = canvasNativeAssistantRoleId(canvasId, 'doubao')
    const accountA = 'a'.repeat(64), accountB = 'b'.repeat(64)
    const legacy = Array.from({ length: 30 }, (_, index) => ({
      id: `legacy-${index}`, title: '', createdAt: index, updatedAt: index,
      messages: index === 29 ? [] : [{ id: 'old-message', role: 'user', content: '旧会话' }],
    }))
    api.read.mockResolvedValueOnce({ ok: true, conversations: { v: 3, roles: { [roleId]: {
      creation: { activeId: null, threads: [] }, generation: { activeId: 'legacy-29', threads: legacy },
    } } } })
    dispose = initConversationPersistence(() => projectId)
    await loadProjectConversations(projectId)
    switchCanvasAssistantRole(roleId)
    const threadA = alignDoubaoCanvasAccount(projectId, roleId, accountA)!
    expect(threadA).not.toBe('legacy-29')
    updateRoleConversationMessages('generation', roleId, threadA, () => [{ id: 'a-msg', role: 'user', content: 'A 的消息' }], projectId)
    const queueA = createCanvasQueueActions(projectId, canvasId, roleId, threadA)
    queueA.enqueue('A 的补充', {})
    const threadB = alignDoubaoCanvasAccount(projectId, roleId, accountB, accountA)!
    expect(threadB).not.toBe(threadA)
    expect(alignDoubaoCanvasAccount(projectId, roleId, accountB)).toBe(threadB)
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
    expect(bindDoubaoCanvasThread(projectId, roleId, threadB, accountA)).toBe(false)
    expect(bindDoubaoCanvasThread(projectId, roleId, threadB, accountB)).toBe(true)
    startNewConversation('generation', accountB)
    expect(getActiveConversationId('generation')).toBe(threadB)
    switchConversation('generation', threadA)
    expect(getActiveConversationId('generation')).toBe(threadB)
    expect(alignDoubaoCanvasAccount(projectId, roleId, accountA, accountB)).toBe(threadA)
    const stored = normalizeToV3({ v: 3, roles: { [roleId]: {
      generation: serializeArea(projectId, 'generation', Date.now(), roleId),
    } } }, Date.now()).roles[roleId].generation
    expect(stored.threads).toHaveLength(32)
    expect(stored.threads.filter(thread => !thread.doubaoAccountKey).map(thread => thread.id)).toEqual(legacy.map(thread => thread.id).reverse())
    expect(stored.threads.find(thread => thread.id === threadA)?.canvasQueue?.[0].text).toBe('A 的补充')
    expect(stored.threads.find(thread => thread.id === threadB)).toMatchObject({ doubaoAccountKey: accountB, messages: [] })
    hydrateArea('doubao-account-reload', 'generation', JSON.parse(JSON.stringify(stored)), Date.now(), roleId)
    expect(alignDoubaoAccountThread('doubao-account-reload', roleId, accountB, Date.now())?.id).toBe(threadB)
    expect(alignDoubaoAccountThread('doubao-account-reload', roleId, accountA, Date.now())?.id).toBe(threadA)
    expect(alignDoubaoAccountThread('doubao-account-reload', canvasNativeAssistantRoleId('scene-two', 'doubao'), accountA, Date.now())?.id).not.toBe(threadA)
  })

  it('keeps deferred queue actions bound to their canvas and thread after navigation', async () => {
    const projectId = 'deferred-queue-actions', roleId = CANVAS_ASSISTANT_ID
    dispose = initConversationPersistence(() => projectId)
    await loadProjectConversations(projectId)
    switchCanvasAssistantRole(roleId)
    const owner = getActiveThread(projectId, 'generation', 1, roleId)
    const a = createCanvasQueueActions(projectId, 'a', roleId, owner.id)
    const b = createCanvasQueueActions(projectId, 'b', roleId, owner.id)
    a.enqueue('场次 A 的补充', {})
    b.enqueue('场次 B 的补充', {})
    const [first, second] = owner.canvasQueue!
    b.startEdit(second.id)
    a.holdUnfinishedEdits()
    expect(owner.canvasQueue?.map(row => row.state)).toEqual(['queued', 'editing'])
    b.holdUnfinishedEdits()
    expect(owner.canvasQueue?.[1]).toMatchObject({ state: 'held', error: expect.stringContaining('修改') })
    startNewConversation('generation')
    const visible = getActiveThread(projectId, 'generation', 2, roleId)
    expect(visible.id).not.toBe(owner.id)
    expect(a.claim(first.id)).toEqual(first)
    expect(b.claim(second.id)).toBeUndefined()
    b.remove(first.id)
    expect(owner.canvasQueue).toHaveLength(2)
    a.remove(first.id)
    expect(b.claim(second.id)?.id).toBe(second.id)
    b.remove(second.id)
    expect(owner.canvasQueue).toEqual([])
    expect(visible.canvasQueue).toBeUndefined()
  })
  it('retains the last background receipt through the outgoing flush and an immediate return before disk catches up', async () => {
    const origin = 'switching-canvas-receipts'
    let visible = origin
    dispose = initConversationPersistence(() => visible)
    await loadProjectConversations(origin)
    const role = canvasNativeAssistantRoleId('shared-canvas', 'workbuddy')
    switchCanvasAssistantRole(role)
    const threadId = getActiveConversationId('generation')!
    const receipt = { id: 'reply', role: 'assistant' as const, content: '第一步', status: 'pending' as const }
    updateRoleConversationMessages('generation', role, threadId, () => [receipt], origin)
    const endSwitch = beginCreationProjectSwitch()
    try {
      updateRoleConversationMessages('generation', role, threadId, () => [{ ...receipt, content: '第二步' }], origin)
      expect(useGenerationCanvasStore.getState().generationAiMessages[0]?.content).toBe('第一步')
      flushConversationsNow(origin)
      expect(getActiveThread(origin, 'generation', 0, role).messages[0].content).toBe('第二步')
      visible = 'other-canvas-receipts'
    } finally { endSwitch() }
    await loadProjectConversations(visible)
    updateRoleConversationMessages('generation', role, threadId, () => [{ ...receipt, content: '任务完成', status: 'done' }], origin)
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
    visible = origin
    await loadProjectConversations(origin)
    expect(getActiveConversationId('generation')).toBe(threadId)
    expect(useGenerationCanvasStore.getState().generationAiMessages[0]).toMatchObject({ content: '任务完成', status: 'done' })
  })
  it('retains every live chat during a stale read and never reseeds a running Hermes thread', async () => {
    const projectId = 'parallel-canvas-chats'
    const canvasId = 'scene'
    dispose = initConversationPersistence(() => projectId)
    await loadProjectConversations(projectId)
    const finishes: (() => void)[] = []
    const run = (roleId: string, content: string) => {
      switchCanvasAssistantRole(roleId)
      const threadId = getActiveConversationId('generation')!
      const finish = startCanvasAssistantTurn({ projectId, canvasId, roleId, threadId,
        scope: JSON.stringify([projectId, canvasId, roleId, threadId]), cancel: vi.fn(), prepareFollowup: () => () => {} }, '')
      if (!finish) throw new Error('并行对话启动失败')
      finishes.push(finish)
      updateRoleConversationMessages('generation', roleId, threadId, () => [{ id: threadId, role: 'assistant', content, status: 'pending' }], projectId)
      return threadId
    }
    try {
      const first = run(CANVAS_ASSISTANT_ID, '第一个回复')
      startNewConversation('generation')
      const second = run(CANVAS_ASSISTANT_ID, '第二个回复')
      const native = canvasNativeAssistantRoleId(canvasId, 'codex')
      run(native, '本机回复')
      await loadProjectConversations(projectId)
      expect(useGenerationCanvasStore.getState().generationAiMessages[0].content).toBe('本机回复')
      api.seed.mockClear()
      switchCanvasAssistantRole(CANVAS_ASSISTANT_ID)
      expect(getActiveConversationId('generation')).toBe(second)
      expect(useGenerationCanvasStore.getState().generationAiMessages[0].content).toBe('第二个回复')
      switchConversation('generation', first)
      expect(useGenerationCanvasStore.getState().generationAiMessages[0].content).toBe('第一个回复')
      expect(api.seed).not.toHaveBeenCalled()
    } finally { finishes.forEach(finish => finish()) }
  })

  it('keeps a live reply attached to its original scene through a role change and a stale project read', async () => {
    const projectId = 'running-workbuddy'
    dispose = initConversationPersistence(() => projectId)
    await loadProjectConversations(projectId)
    const roleId = canvasNativeAssistantRoleId('scene-a', 'workbuddy')
    switchCanvasAssistantRole(roleId)
    const threadId = getActiveConversationId('generation')!
    const cancel = vi.fn()
    const finish = startCanvasAssistantTurn({ projectId, canvasId: 'scene-a', roleId, threadId,
      scope: JSON.stringify([projectId, 'scene-a', roleId, threadId]), cancel, prepareFollowup: () => () => {} }, '正在执行')
    if (!finish) throw new Error('未能创建测试请求')
    try {
      const reply = { id: 'reply', role: 'assistant' as const, status: 'pending' as const, content: '正在查找场次' }
      updateRoleConversationMessages('generation', roleId, threadId, () => [reply], projectId)
      switchCanvasAssistantRole(canvasNativeAssistantRoleId('scene-b', 'workbuddy'))
      await loadProjectConversations(projectId)
      expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
      expect(getActiveThread(projectId, 'generation', Date.now(), roleId).messages).toEqual([reply])
      updateRoleConversationMessages('generation', roleId, threadId, () => [{ ...reply, status: 'done', content: '共两场' }], projectId)
      expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
      switchCanvasAssistantRole(roleId)
      expect(useGenerationCanvasStore.getState().generationAiMessages[0]).toMatchObject({ status: 'done', content: '共两场' })
      expect(cancel).not.toHaveBeenCalled()
    } finally {
      finish()
    }
  })
  it('preserves a failed Hermes response with no tool receipt after saving and reopening the project', () => {
    const role = CANVAS_ASSISTANT_ID
    const message = { id: 'reply', role: 'assistant' as const, content: '这一步没有返回处理结果。', status: 'error' as const }
    syncActiveMessages('no-tool-response', 'generation', [message], 2, role)
    const saved = serializeArea('no-tool-response', 'generation', 3, role)
    const stored = normalizeToV3({ v: 3, roles: { [role]: { generation: saved } } }, 4)
    expect(hydrateArea('restored-error', 'generation', stored.roles[role].generation, 5, role)).toEqual([message])
  })
  it('keeps tool-only receipts across save/reload and marks interrupted work honestly', () => {
    const role = canvasNativeAssistantRoleId('receipt-history')
    const reference = { projectId: 'receipts', canvasId: 'receipt-history', kind: 'node' as const, id: 'n', label: '角色卡.png' }
    const canvasActivity = [
      { id: 'done', toolName: 'oxlyc_add_nodes', label: '创建节点', status: 'done' as const, references: [reference] },
      { id: 'pending', toolName: 'oxlyc_generate', label: '生成图片', status: 'running' as const },
    ]
    hydrateArea('receipts', 'generation', null, 1, role)
    syncActiveMessages('receipts', 'generation', [{ id: 'a', role: 'assistant', content: '', status: 'pending', canvasActivity, canvasReferences: [reference] }], 2, role)
    const saved = serializeArea('receipts', 'generation', 3, role)
    expect(saved.threads[0].messages).toHaveLength(1)
    expect(saved.threads[0].messages[0].canvasActivity).toEqual(canvasActivity)
    const restored = hydrateArea('restored-receipts', 'generation', saved, 4, role)[0]
    expect(restored.content).toBe('')
    expect(restored.status).toBe('cancelled')
    expect(restored.canvasActivity!.map(row => row.status)).toEqual(['done', 'cancelled'])
    expect(restored.canvasReferences).toEqual([reference])
  })
  it('serializes and restores Skill receipts separately from user content', () => {
    const role = canvasNativeAssistantRoleId('skill-history')
    const nativeSkill = { id: 'user:one', name: '本条写作 Skill', status: 'provided' as const }
    hydrateArea('skill-before', 'generation', null, 1, role)
    syncActiveMessages('skill-before', 'generation', [{ id: 'u', role: 'user', content: '用户原文', nativeSkill }], 2, role)
    const saved = serializeArea('skill-before', 'generation', 3, role)
    expect(saved.threads[0].messages[0]).toEqual({ id: 'u', role: 'user', content: '用户原文', nativeSkill })
    hydrateArea('skill-after', 'generation', saved, 4, role)
    expect(getActiveThread('skill-after', 'generation', 5, role).messages[0]).toEqual(saved.threads[0].messages[0])
  })
  it('preserves file and source-node attachments through renderer serialization, host sanitation and reload', () => {
    const role = canvasNativeAssistantRoleId('attachment-history')
    const file = { id: 'image', fileName: '角色参考.png', contentType: 'image/png', sizeBytes: 30, kind: 'image' as const,
      status: 'ready' as const, url: 'oxlyc-local://asset/attachment-before/assets/portrait.png',
      source: { projectId: 'attachment-before', canvasId: 'attachment-history', nodeId: 'character-1' } }
    const nativeSkill = { id: 'user:deleted-later', name: '保留技能回执', status: 'provided' as const }
    hydrateArea('attachment-before', 'generation', null, 1, role)
    syncActiveMessages('attachment-before', 'generation', [
      { id: 'old', role: 'user', content: '原聊天仍在。' },
      { id: 'u', role: 'user', content: '保留\n台词、标点。', nativeSkill, attachments: [{ ...file, previewUrl: 'blob:temporary' },
        { ...file, id: 'bad', url: 'blob:expired' }, { ...file, id: 'pending', status: 'uploading' }] },
    ], 2, role)
    const saved = serializeArea('attachment-before', 'generation', 3, role)
    expect(saved.threads[0].messages[1].attachments).toEqual([file])
    const stored = normalizeToV3(JSON.parse(JSON.stringify({ v: 3, roles: { [role]: { generation: saved } } })), 4)
    const restored = hydrateArea('attachment-after', 'generation', stored.roles[role].generation, 5, role)
    expect(restored).toEqual([
      { id: 'old', role: 'user', content: '原聊天仍在。' },
      { id: 'u', role: 'user', content: '保留\n台词、标点。', nativeSkill, attachments: [file] },
    ])
    expect(JSON.stringify(saved)).not.toContain('blob:')
    const corrupted = structuredClone(stored.roles[role].generation)
    Object.assign(corrupted.threads[0].messages[1].attachments![0], { source: {} })
    expect(hydrateArea('attachment-corrupt', 'generation', corrupted, 6, role)[1]).toMatchObject({
      id: 'u', content: '保留\n台词、标点。', nativeSkill, attachments: [],
    })
  })
  it('preserves Hermes and each canvas history without seeding native messages into Hermes', async () => {
    dispose = initConversationPersistence(() => 'native-isolation')
    await loadProjectConversations('native-isolation')
    const hermes = [{ id: 'h', role: 'user' as const, content: 'Hermes 原消息' }]
    useGenerationCanvasStore.getState().setGenerationAiMessages(hermes)
    const native = canvasNativeAssistantRoleId('canvas-one')
    switchCanvasAssistantRole(native)
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
    api.seed.mockClear()
    const thread = getActiveConversationId('generation')!
    updateRoleConversationMessages('generation', native, thread, () => [{ id: 'n', role: 'assistant', content: 'Codex 回复' }], 'native-isolation')
    const workbuddy = canvasNativeAssistantRoleId('canvas-one', 'workbuddy')
    switchCanvasAssistantRole(workbuddy)
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
    const workbuddyThread = getActiveConversationId('generation')!
    updateRoleConversationMessages('generation', workbuddy, workbuddyThread, () => [{ id: 'w', role: 'assistant', content: 'Workbuddy 回复' }], 'native-isolation')
    switchCanvasAssistantRole(native)
    expect(useGenerationCanvasStore.getState().generationAiMessages[0].content).toBe('Codex 回复')
    switchCanvasAssistantRole(workbuddy)
    expect(useGenerationCanvasStore.getState().generationAiMessages[0].content).toBe('Workbuddy 回复')
    switchCanvasAssistantRole(canvasNativeAssistantRoleId('canvas-two'))
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
    expect(api.seed).not.toHaveBeenCalled()
    // A late result stays in its original canvas thread.
    updateRoleConversationMessages('generation', native, thread, messages => [...messages, { id: 'late', role: 'assistant', content: '迟到结果' }], 'native-isolation')
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
    switchCanvasAssistantRole(native)
    expect(getCanvasAssistantRole()).toBe(native)
    expect(listConversations('generation')[0].messages.map(m => m.content)).toEqual(['Codex 回复', '迟到结果'])
    expect(listLegacyCanvasConversations()).toEqual([])
    expect(api.seed).not.toHaveBeenCalled()
    switchCanvasAssistantRole(CANVAS_ASSISTANT_ID)
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual(hermes)
    await persistActiveProjectConversations('native-isolation')
    expect(api.write).toHaveBeenCalledWith('native-isolation', expect.objectContaining({ roles: expect.objectContaining({
      [native]: expect.objectContaining({ generation: expect.objectContaining({ threads: expect.arrayContaining([
        expect.objectContaining({ messages: expect.arrayContaining([expect.objectContaining({ content: 'Codex 回复' })]) }),
      ]) }) }),
    }) }))
  })
})
