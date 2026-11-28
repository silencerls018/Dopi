import { afterEach, describe, expect, it, vi } from 'vitest'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../../../electron/shared/canvasAssistant'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { startCanvasAssistantTurn } from '../generationCanvas/agent/canvasAssistantTurn'
import { getActiveThread, hydrateArea, serializeArea, syncActiveMessages } from './conversationThreads'
import { normalizeToV3 } from '../../../electron/conversations/conversationsStore'
import { getActiveConversationId, getCanvasAssistantRole, initConversationPersistence, listConversations,
  listLegacyCanvasConversations, loadProjectConversations, prepareConversationsForTaskReset,
  switchCanvasAssistantRole, updateRoleConversationMessages } from './conversationPersistence'

const api = vi.hoisted(() => ({ read: vi.fn(async () => ({ ok: true, conversations: null })),
  write: vi.fn(async () => ({ ok: true })), seed: vi.fn() }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ conversations: api }) }))
vi.mock('../../api/desktopClient', () => ({ seedWorkbenchAgentSession: api.seed }))
let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); vi.clearAllMocks() })

describe('native canvas conversation isolation', () => {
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
    await prepareConversationsForTaskReset('native-isolation')
    expect(api.write).toHaveBeenCalledWith('native-isolation', expect.objectContaining({ roles: expect.objectContaining({
      [native]: expect.objectContaining({ generation: expect.objectContaining({ threads: expect.arrayContaining([
        expect.objectContaining({ messages: expect.arrayContaining([expect.objectContaining({ content: 'Codex 回复' })]) }),
      ]) }) }),
    }) }))
  })
})
