import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId } from '../shared/canvasAssistant'
import { NATIVE_CANVAS_AGENTS } from '../shared/nativeCanvas'
import { registerConversationsIpc } from './conversationsIpc'
import { sanitizeMessages, type PersistedConversations } from './conversationsStore'
import {
  __resetConversationThreadsForTests, hydrateArea, serializeArea, syncActiveMessages,
} from '../../src/workbench/ai/conversationThreads'
import type { WorkbenchAiMessage } from '../../src/workbench/ai/workbenchAiTypes'
import { conversationContext, directCanvasHistory } from '../../src/workbench/generationCanvas/agent/directCanvasHistory'

type Handler = (...args: unknown[]) => Promise<unknown>
const mock = vi.hoisted(() => ({ root: '', handlers: new Map<string, Handler>() }))
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, handler: Handler) => mock.handlers.set(name, handler) } }))
vi.mock('../runtimePaths', () => ({ getWorkspaceRepositoryDeps: () => ({}) }))
vi.mock('../workspace/workspaceRepository', () => ({ resolveWorkspaceProjectDir: () => mock.root }))
vi.mock('../projects/projectTaskReset', () => ({ projectTaskResetAt: () => 0 }))
beforeEach(() => {
  mock.root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-native-history-'))
  fs.mkdirSync(path.join(mock.root, '.oxlyc'))
  mock.handlers.clear()
  registerConversationsIpc()
})
afterEach(() => { fs.rmSync(mock.root, { recursive: true, force: true }) })
const area = (content: string) => ({ activeId: 't', threads: [{ id: 't', title: '', createdAt: 1, updatedAt: 2, messages: [{ id: 'm', role: 'user', content }] }] })
const read = () => mock.handlers.get('oxlyc:conversations:read')!({}, { projectId: 'p' }) as Promise<{ ok: boolean; conversations: PersistedConversations }>
const write = (roles: unknown) => mock.handlers.get('oxlyc:conversations:write')!({}, { projectId: 'p', roles, preserveLegacyCanvas: true })

it('distinguishes a new project from unreadable history and refuses to overwrite unsupported formats', async () => {
  const file = path.join(mock.root, '.oxlyc', 'conversations.json')
  expect(await read()).toMatchObject({ ok: true, conversations: null })
  for (const raw of ['{"v":4,"roles":{"future":{}}}', '{"v":3,"roles":[]}', 'null', '{']) {
    fs.writeFileSync(file, raw)
    expect(await read()).toMatchObject({ ok: false })
    expect(await write({ [CANVAS_ASSISTANT_ID]: { generation: area('新对话') } })).toMatchObject({ ok: false })
    expect(fs.readFileSync(file, 'utf8')).toBe(raw)
  }
  for (const legacy of [{ generationMessages: [] }, { v: 1, creationMessages: [] }, { v: 2, generation: area('旧对话') }]) {
    fs.writeFileSync(file, JSON.stringify(legacy))
    expect(await read()).toMatchObject({ ok: true, conversations: { v: 3 } })
  }
})

it('keeps plain completed messages eligible after a cold restart, never reviving partial answers as completed', async () => {
  const roles = [CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId('scene', 'dopi'),
    ...NATIVE_CANVAS_AGENTS.map(agent => canvasNativeAssistantRoleId('scene', agent))]
  const statuses = ['done', 'cancelled', 'streaming', 'pending', 'error', undefined] as const
  function turns(role: string): WorkbenchAiMessage[] {
    return statuses.flatMap<WorkbenchAiMessage>((status, i) => [
      { id: 'u' + i, role: 'user', content: '写一段雨夜文案', canvasRequest: { canvasId: 'scene', independent: true } },
      { id: 'a' + i, role: 'assistant', content: role + ' 的回复 ' + i, status },
    ])
  }
  const payload = Object.fromEntries(roles.map(role => {
    syncActiveMessages('p', 'generation', turns(role), 1, role)
    return [role, { generation: serializeArea('p', 'generation', 2, role) }]
  }))
  expect(await write(payload)).toEqual({ ok: true })
  __resetConversationThreadsForTests()
  const stored = (await read()).conversations.roles
  for (const role of roles) {
    const messages = hydrateArea('p', 'generation', stored[role].generation, 3, role)
    expect(messages.map(message => message.content)).toEqual(turns(role).map(message => message.content))
    expect(messages[0].canvasRequest).toEqual({ canvasId: 'scene', independent: true })
    expect(messages.filter(m => m.role === 'assistant').map(m => m.status))
      .toEqual(['done', 'cancelled', 'cancelled', 'cancelled', 'error', undefined])
  }
})

it('does not coerce malformed values or user-supplied statuses into a completion receipt', () => {
  const assistant = { id: 'm', role: 'assistant', content: '正文' }
  const user = { ...assistant, role: 'user' }
  expect(sanitizeMessages([{ ...assistant, status: ['done'] }, { ...user, status: 'done' }])).toEqual([assistant, user])
})

it('resumes the last saved draft only for the original service on the same canvas', async () => {
  const role = canvasNativeAssistantRoleId('scene', 'dopi')
  const request = { canvasId: 'scene', independent: true as const, directVendorKey: 'vendor-one' }
  const pair: WorkbenchAiMessage[] = [
    { id: 'u', role: 'user', content: '写一段雨夜文案', canvasRequest: request },
    { id: 'a', role: 'assistant', content: '巷口的灯影落进雨水。', status: 'done' },
  ]
  syncActiveMessages('p', 'generation', pair, 1, role)
  expect(await write({ [role]: { generation: serializeArea('p', 'generation', 2, role) } })).toEqual({ ok: true })
  __resetConversationThreadsForTests()
  const saved = (await read()).conversations.roles[role].generation
  const history = hydrateArea('p', 'generation', saved, 3, role)
  const followup = conversationContext(history, '短一点', request.directVendorKey)
  expect(directCanvasHistory(followup, 'scene', true)).toEqual(pair.map(({ role, content }) => ({ role, content })))
  expect(directCanvasHistory(followup, 'another', true)).toEqual([])
  expect(conversationContext(history, '短一点', 'vendor-two')).toEqual([])
})

it('keeps active, queued and unfinished chats when the history limit is reached', async () => {
  const role = canvasNativeAssistantRoleId('scene', 'workbuddy')
  const threads = Array.from({ length: 34 }, (_, i) => ({ id: 't' + i, updatedAt: i, messages: [] as unknown[] }))
  Object.assign(threads[1], { canvasQueue: [{ id: 'queue', text: '接着写', canvasId: 'scene', state: 'queued', createdAt: 1 }] })
  threads[2].messages.push({ id: 'pending', role: 'assistant', content: '开头', status: 'streaming' })
  expect(await write({ [role]: { generation: { activeId: 't0', threads } } })).toEqual({ ok: true })
  const saved = (await read()).conversations.roles[role].generation
  expect(saved.activeId).toBe('t0')
  expect(saved.threads).toHaveLength(30)
  expect(saved.threads.map(t => t.id)).toEqual(expect.arrayContaining(['t0', 't1', 't2', 't33']))
})

it('round-trips ordinary generated destinations and earlier references-only messages for native and Hermes turns', async () => {
  const reference = { projectId: 'p', canvasId: 'child-destination', kind: 'node', id: 'image-a' }
  const activity = { id: 'call', toolName: 'oxlyc_generate', label: '生成素材', status: 'done', targetCanvasId: reference.canvasId, references: [reference] }
  const old = { id: 'old', role: 'assistant', content: '已生成', canvasReferences: [reference] }
  const current = { ...old, id: 'new', canvasActivity: [activity] }
  const turn = { creation: area(''), generation: { activeId: 't', threads: [{ ...area('').threads[0], messages: [old, current] }] } }
  const roles = [CANVAS_ASSISTANT_ID, canvasNativeAssistantRoleId('origin')]
  await write(Object.fromEntries(roles.map(role => [role, turn])))
  const saved = (await read()).conversations.roles
  for (const name of roles) {
    const [legacyMessage, message] = saved[name].generation.threads[0].messages
    expect(legacyMessage.canvasReferences).toEqual([reference])
    expect(legacyMessage.canvasActivity).toBeUndefined()
    expect(message.canvasActivity).toEqual([activity])
    expect(message.canvasReferences).toEqual([reference])
  }
})

it('round-trips real output identities and sanitized activities without persisting raw tool data', async () => {
  const role = canvasNativeAssistantRoleId('canvas-one')
  const reference = { kind: 'group', id: 'g', projectId: 'p', canvasId: 'canvas-one', label: '人物组' }
  const activity = { id: 'call', toolName: 'oxlyc_edit_canvas', label: '整理分组', status: 'done', references: [reference] }
  const message = { id: 'result', role: 'assistant', content: '', status: 'done', canvasActivity: [{ ...activity, rawArgs: 'private' }],
    canvasReferences: [{ ...reference, filePath: 'private' }] }
  await write({ [role]: { creation: area('保留'), generation: { activeId: 't', threads: [{ id: 't', title: '整理', createdAt: 1, updatedAt: 2, messages: [message] }] } } })
  expect((await read()).conversations.roles[role].generation.threads[0].messages[0]).toEqual({
    id: 'result', role: 'assistant', content: '', status: 'done', canvasActivity: [activity], canvasReferences: [reference],
  })
  expect(sanitizeMessages([{ ...message, role: 'user' }])[0].canvasActivity).toBeUndefined()
})

it('round-trips per-message Skill receipts without changing the user text or legacy messages', async () => {
  const role = canvasNativeAssistantRoleId('canvas-one')
  const generation = area('整理这段原文')
  const nativeSkill = { id: 'user:one', name: '我的中文 Skill', status: 'provided' as const }
  Object.assign(generation.threads[0].messages[0], { nativeSkill })
  await write({ [role]: { creation: area('旧消息'), generation } })
  const stored = (await read()).conversations.roles[role]
  expect(stored.generation.threads[0].messages[0]).toEqual({ id: 'm', role: 'user', content: '整理这段原文', nativeSkill })
  expect(stored.creation.threads[0].messages[0]).toEqual({ id: 'm', role: 'user', content: '旧消息' })
})

it('round-trips uploaded files and node identities through real conversation storage without private preview data', async () => {
  const role = canvasNativeAssistantRoleId('canvas-one')
  const file = { id: 'sql', fileName: 'schema.sql', url: 'oxlyc-local://asset/p/assets/schema.sql', contentType: 'application/sql',
    kind: 'file', sizeBytes: 20, status: 'ready', source: { projectId: 'p', canvasId: 'canvas-one', nodeId: 'node-one' } }
  const generation = area('原文\n第二行，不能改。')
  Object.assign(generation.threads[0].messages[0], { attachments: [{ ...file, previewUrl: 'blob:private', localPath: 'C:/private.sql' },
    { ...file, id: 'corrupt', url: 'blob:expired' }] })
  await write({ [role]: { creation: area('旧普通消息'), generation } })
  expect((await read()).conversations.roles[role].generation.threads[0].messages[0]).toEqual({
    id: 'm', role: 'user', content: '原文\n第二行，不能改。', attachments: [file],
  })
  const bytes = fs.readFileSync(path.join(mock.root, '.oxlyc', 'conversations.json'), 'utf8')
  expect(bytes).not.toContain('blob:')
  expect(bytes).not.toContain('C:/private.sql')
  expect(sanitizeMessages([{ id: 'old', role: 'user', content: '原来的文字' }])).toEqual([{ id: 'old', role: 'user', content: '原来的文字' }])
  expect(sanitizeMessages([{ id: 'a', role: 'assistant', content: '回复', attachments: [file] }])[0].attachments).toBeUndefined()
})

it('only persists bounded display metadata on user messages', () => {
  const base = { id: 'm', role: 'user', content: '原文' }
  const skill = { id: 'user:one', name: 'Skill', status: 'model-read', path: 'private path', body: 'not history metadata' }
  expect(sanitizeMessages([{ ...base, nativeSkill: skill }])[0].nativeSkill).toEqual({ id: 'user:one', name: 'Skill' })
  for (const nativeSkill of [{ ...skill, id: '' }, { ...skill, name: 'x'.repeat(201) }, { ...skill, id: 'a\0b' }]) {
    expect(sanitizeMessages([{ ...base, nativeSkill }])[0]).toEqual(base)
  }
  expect(sanitizeMessages([{ ...base, role: 'assistant', nativeSkill: skill }])[0].nativeSkill).toBeUndefined()
})

it('round-trips per-canvas native buckets beyond the crew-role cap, including encoded canvas IDs', async () => {
  const crew = Object.fromEntries(Array.from({ length: 32 }, (_, i) => [`crew-${i}`, { creation: area('角色'), generation: area('原聊天') }]))
  const native = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [canvasNativeAssistantRoleId(`画布 ${i}`, NATIVE_CANVAS_AGENTS[i % NATIVE_CANVAS_AGENTS.length]), { creation: area(''), generation: area(`智能体 ${i}`) }]))
  expect(await write({ ...crew, ...native })).toEqual({ ok: true })
  const result = await read()
  expect(result.ok).toBe(true)
  expect(Object.keys(result.conversations.roles)).toHaveLength(72)
  expect(result.conversations.roles[canvasNativeAssistantRoleId('画布 39', NATIVE_CANVAS_AGENTS[39 % NATIVE_CANVAS_AGENTS.length])].generation.threads[0].messages[0].content).toBe('智能体 39')
  for (let i = 0; i < 40; i++) expect(result.conversations.roles[canvasNativeAssistantRoleId(`画布 ${i}`, NATIVE_CANVAS_AGENTS[i % NATIVE_CANVAS_AGENTS.length])].generation.threads[0].messages[0].content).toBe(`智能体 ${i}`)
})

it('persists native updates while preserving legacy custom chats byte-for-value', async () => {
  const native = canvasNativeAssistantRoleId('canvas-one')
  const legacy = { ...area('原角色台词'), customExtra: { source: '用户自定义' } }
  fs.writeFileSync(path.join(mock.root, '.oxlyc', 'conversations.json'), JSON.stringify({ v: 3, roles: {
    custom: { creation: area('创作'), generation: legacy }, [native]: { creation: area(''), generation: area('旧 Codex') },
  } }))
  expect(await write({ custom: { creation: area('创作'), generation: area('不应覆盖原角色') },
    [native]: { creation: area(''), generation: area('新 Codex') } })).toEqual({ ok: true })
  const stored = JSON.parse(fs.readFileSync(path.join(mock.root, '.oxlyc', 'conversations.json'), 'utf8'))
  expect(stored.roles.custom.generation).toEqual(legacy)
  expect(stored.roles[native].generation.threads[0].messages[0].content).toBe('新 Codex')
  expect((await read()).conversations.roles[native].generation.threads[0].messages[0].content).toBe('新 Codex')
})
