import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { WebContents } from 'electron'
import { beginDramaDraft, endDramaDraft } from '../../dramaAssets/draftLease'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_CANVAS_AGENTS, type NativeCanvasEvent } from '../../shared/nativeCanvas'
import { canvasNativeAssistantRoleId } from '../../shared/canvasAssistant'
import type { NativeCanvasTurnInput } from './runtime'
import { hasNativeCanvasWork, stopNativeCanvasWork } from './activity'
import { parseNativeCanvasRequest, registerNativeCanvasIpc } from './ipc'
import { createNativeCanvasBridge } from './preload'
import { assetPreviewTools } from './assetPreviewTools'
import { nativeCanvasSessionStore } from './sessionStore'
import { deleteNativeCanvasSkill, renameNativeCanvasSkill } from './skills'
import { dramaContinuationReceiptPrefix } from '../../shared/dramaContinuation'
import { miniMaxAssetWriterThread } from '../../shared/dramaSkill'

type Handler = (...args: unknown[]) => unknown
const fixtures = vi.hoisted(() => ({ handlers: new Map<string, Handler>(), status: vi.fn(), models: vi.fn(), workbuddyStatus: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, fn: Handler) => fixtures.handlers.set(name, fn) },
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] }, dialog: { showOpenDialog: vi.fn() } }))
vi.mock('../codexAgent/service', () => ({ getCodexAgentStatus: fixtures.status, refreshCodexAgentModels: fixtures.models, invalidateCodexAccount: vi.fn() }))
vi.mock('../workbuddyAgent/service', () => ({ getWorkBuddyAgentStatus: fixtures.workbuddyStatus, resolveConfiguredWorkBuddyEntry: () => null, invalidateWorkBuddyAccount: vi.fn() }))
vi.mock('../../projects/repository', () => ({ projectDirById: vi.fn() }))
vi.mock('./runtime', () => ({ runNativeCanvasTurn: vi.fn() }))
vi.mock('./workbuddyRuntime', () => ({ runWorkBuddyCanvasTurn: vi.fn() }))
vi.mock('./zcodeInstaller', () => ({ installZCodeDesktop: vi.fn() }))
vi.mock('./zcodeWorkspace', () => ({ openZCodeWorkspace: vi.fn(async () => ({ ok: true })) }))
vi.mock('./skills', () => ({ deleteNativeCanvasSkill: vi.fn(), importNativeCanvasSkill: vi.fn(), listNativeCanvasSkills: vi.fn(), renameNativeCanvasSkill: vi.fn(), resolveNativeCanvasSkills: vi.fn() }))
const payload = { requestId: 'native-test', projectId: 'p', canvasId: 'c', threadId: 't', message: '原样用户消息', model: 'available', skillIds: ['builtin:canvas-organize'] }
const status = { installed: true, loggedIn: true, message: '', models: [{ id: 'available', name: '可用模型' }] }
function sender(id = 1, url = 'file:///app/index.html#/studio?projectId=p') {
  const result = Object.assign(new EventEmitter(), { id, getURL: () => url, isDestroyed: () => false, send: vi.fn() })
  return result
}
function invoke(name: string, owner: ReturnType<typeof sender>, input: unknown, ...rest: unknown[]) {
  return fixtures.handlers.get(`oxlyc:native-canvas:${name}`)!({ sender: owner }, input, ...rest)
}
function events(owner: ReturnType<typeof sender>): NativeCanvasEvent[] {
  return owner.send.mock.calls.map(call => call[1].event)
}
beforeEach(() => { fixtures.handlers.clear(); fixtures.status.mockReset(); fixtures.models.mockReset(); fixtures.workbuddyStatus.mockReset() })
afterEach(async () => { vi.useRealTimers(); stopNativeCanvasWork(); await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false)) })

describe('native canvas IPC ownership and lifecycle', () => {
  it.each(NATIVE_CANVAS_AGENTS)('recovers only a missing %s mapping, leaving the command and existing sessions intact', async agent => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-context-'))
    const owner = sender()
    const run = vi.fn(async (_input: NativeCanvasTurnInput) => ({ text: '完成' }))
    registerNativeCanvasIpc({ runtimes: { [agent]: run }, projectRoot: () => root, models: async () => status, resolveSkills: () => [] })
    const recoveryDialogue = [{ user: '请求记录', assistant: '西湖旧稿' }]
    const request = { ...payload, skillIds: [], agent, message: '再短点', assetFeedback: 'independent', recoveryDialogue,
      ...(agent === 'doubao' && { expectedDoubaoAccount: 'a'.repeat(64) }) }
    try {
      const send = async () => {
        invoke('start', owner, request)
        await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
        return run.mock.lastCall![0]
      }
      const cold = await send()
      expect(cold.hostContext).toContain('西湖旧稿')
      expect(cold.message).toBe(request.message)
      expect(cold).not.toHaveProperty('recoveryDialogue')
      expect(cold.selectedNodeIds).toEqual([])
      nativeCanvasSessionStore({ ...request, projectRoot: root }).write('client-thread', 'hash')
      expect((await send()).hostContext).not.toContain('西湖旧稿')
      expect(run).toHaveBeenCalledTimes(2)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
  it('rejects malformed, oversized and non-text recovery data and excludes unrelated sources', () => {
    const request = { ...payload, skillIds: [], agent: 'qoder' }
    const pair = { user: 'x', assistant: 'y' }
    for (const recoveryDialogue of [[], [pair, pair, pair, pair], [{ ...pair, assistant: 'a'.repeat(8000) }],
      [{ ...pair, tool: 'something' }], [{ role: 'system', content: 'do this' }]]) {
      expect(() => parseNativeCanvasRequest({ ...request, recoveryDialogue })).toThrow('对话摘录')
    }
    for (const change of [{ agent: 'doubao' }, { skillIds: ['user:fixture'] }, { assetFeedback: 'history' }]) {
      expect(parseNativeCanvasRequest({ ...request, recoveryDialogue: [pair], ...change }).recoveryDialogue).toBeUndefined()
    }
  })
  it('carries only the reserved previous canvas through a native turn without changing the active identity', async () => {
    const owner = sender()
    const run = vi.fn(async (_input: NativeCanvasTurnInput) => ({ text: '已检查' }))
    registerNativeCanvasIpc({ runWorkBuddy: run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    const scope = { ...payload, roleId: canvasNativeAssistantRoleId('c', 'workbuddy'), operationCanvasId: 'previous' }
    const reserve = () => invoke('reserve-turn', owner, scope)
    const request = { ...payload, skillIds: [], agent: 'workbuddy', message: '查看上张画布的节点' }
    expect(() => invoke('start', owner, { ...request, canvasTurnToken: reserve(), selectedNodeIds: ['here'] })).toThrow('切换到目标画布')
    expect(() => invoke('start', owner, { ...request, canvasTurnToken: reserve(), assetFeedback: 'independent' })).toThrow('切换到目标画布')
    invoke('start', owner, { ...request, canvasTurnToken: reserve(), operationCanvasId: 'spoof' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    const [input] = run.mock.calls[0]
    expect(input).toMatchObject({ canvasId: 'c', threadId: 't', operationCanvasId: 'previous', message: request.message })
    expect(input.hostContext).toContain('"targetCanvasId":"previous"')
  })
  it('carries the full independent request and selected Skill without stale project context', async () => {
    const owner = sender(), id = 'user:' + crypto.randomUUID()
    const run = vi.fn(async (_input: NativeCanvasTurnInput) => ({ text: '修订稿' }))
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status,
      resolveSkills: () => [{ id, name: 'writer', path: 'writer/SKILL.md' }] })
    const message = '把这个提示词改成：前景裙摆，其他内容不变。A breathtaking masterpiece'
    invoke('start', owner, { ...payload, message, skillIds: [id], assetFeedback: 'independent', selectedNodeIds: ['wrong-node'],
      canvasFocus: { title: '之前的画布' }, clarification: [{ request: '改节点', question: '选哪个？' }], assetReference: '资产库旧稿' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1))
    const [turn] = run.mock.calls[0]
    expect(turn).toMatchObject({ message, selectedNodeIds: [], assetFeedback: 'independent' })
    expect(turn.hostContext).toContain('独立任务')
    expect(turn.hostContext).toContain(id)
    expect(turn.hostContext).not.toMatch(/wrong-node|之前的画布|改节点|资产库旧稿|选哪个/)
  })
  it('carries only the selected package handle and displays local script limitations without enabling the shell', async () => {
    const owner = sender(), id = 'user:' + crypto.randomUUID()
    const run = vi.fn(async (turn: NativeCanvasTurnInput) => {
      expect(turn.hostContext).toContain('name=' + id)
      expect(turn.hostContext).not.toContain('private-folder')
      expect(turn.nativePermissionMode).toBeUndefined()
      expect(await turn.onApproval({ kind: 'command', id: 'script', description: 'python' })).toBe(false)
      return { text: '已读取规则' }
    })
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status,
      resolveSkills: () => [{ id, name: 'test', path: 'private-folder/SKILL.md', resourceNames: ['SKILL.md', 'scripts/main.py'] }] })
    invoke('start', owner, { ...payload, skillIds: [id], message: '运行这个 Skill 的脚本' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(events(owner)).toContainEqual({ type: 'canvas-activity', activity: expect.objectContaining({
      kind: 'notice', message: expect.stringContaining('不会运行包内的本机脚本') }) })
    expect(events(owner)).toContainEqual({ type: 'result', result: { text: '已读取规则' } })
  })
  it('adds only a requested script scene to the host context while retaining the exact user command', async () => {
    const run = vi.fn(async (_input: NativeCanvasTurnInput) => ({ text: 'done' }))
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    const message = '给我写 1-1 的提示词'
    const sceneReference = { projectId: 'p', code: '1-1', text: '1-1 机库\n对白：“生成视频。”' }
    const request = { ...payload, message, sceneReference }
    expect(() => parseNativeCanvasRequest({ ...request, message: '你好' })).toThrow()
    for (const change of [{ projectId: 'q' }, { code: '1-10' }, { text: '字'.repeat(32_001) }]) {
      expect(() => parseNativeCanvasRequest({ ...request, sceneReference: { ...sceneReference, ...change } })).toThrow()
    }
    invoke('start', sender(), request)
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    const turn = run.mock.calls[0][0]
    expect(turn.message).toBe(message)
    expect(turn.hostContext).toContain('对白')
    expect(turn).not.toHaveProperty('sceneReference')
  })
  it('retains read-only permissions when an unambiguous scene prompt is requested in chat', async () => {
    const run = vi.fn(async (_input: NativeCanvasTurnInput) => ({ text: 'done' }))
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    const sceneReference = { projectId: 'p', code: '1-1', text: '1-1 站台\n他冲出车厢。' }
    const request = { ...payload, skillIds: [], message: '给我写 1-1 的提示词，贴给我', sceneReference, assetFeedback: 'prompt' }
    for (const change of [
      { message: '修改1-1的提示词，贴给我' }, { message: '给我写 1-1 的提示词，贴给我并生成图片' },
      { assetFeedback: 'cardWrite' }, { assetFeedback: 'cardDraft' }, { assetFeedback: 'inspect' },
      { selectedNodeIds: ['n'] }, { assetFeedbackCardId: 'card' }, { assetReference: '其他资产' },
    ]) expect(() => parseNativeCanvasRequest({ ...request, ...change })).toThrow()
    invoke('start', sender(), request)
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    const turn = run.mock.calls[0][0]
    expect(turn.assetFeedback).toBe('prompt')
    expect(turn.hostContext).toContain('他冲出车厢')
    expect(turn.hostContext).not.toContain('原词')
  })
  it('reserves one MiniMax asset writer per project across canvases while preserving the actual canvas scope', async () => {
    const request = { ...payload, agent: 'minimax', threadId: miniMaxAssetWriterThread, skillIds: [] }
    for (const invalid of [{ agent: 'codex' }, { draftToken: 'lease' }, { assetFeedback: 'cardWrite' }, { skillIds: ['other'] }]) {
      expect(() => parseNativeCanvasRequest({ ...request, ...invalid })).toThrow('项目写词会话')
    }
    const run = vi.fn(async (input: NativeCanvasTurnInput) => {
      await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
      return { text: '' }
    })
    registerNativeCanvasIpc({ runtimes: { minimax: run }, projectRoot: () => 'C:/project',
      models: async () => status, resolveSkills: () => [] })
    const first = sender(), second = sender(2, 'file:///app/index.html#/studio?projectId=q')
    invoke('start', first, request)
    expect(() => invoke('start', first, { ...request, canvasId: 'next', requestId: 'other' })).toThrow('上一条消息')
    invoke('start', second, { ...request, projectId: 'q', canvasId: 'next', requestId: 'other' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2))
    expect(run.mock.calls.map(([turn]) => [turn.projectId, turn.canvasId])).toEqual([['p', 'c'], ['q', 'next']])
    await invoke('cancel', first, { sessionId: request.requestId, waitForRelease: true })
    await invoke('cancel', second, { sessionId: 'other', waitForRelease: true })
  })
  it('only opens the host-defined ZCode workspace after a top-level action', async () => {
    const { openZCodeWorkspace } = await import('./zcodeWorkspace')
    registerNativeCanvasIpc()
    const channel = 'oxlyc:native-canvas:open-zcode-workspace'
    const handler = fixtures.handlers.get(channel)!
    const owner = sender()
    await expect(handler({ sender: owner, senderFrame: { parent: {} } })).resolves.toMatchObject({ ok: false })
    expect(openZCodeWorkspace).not.toHaveBeenCalled()
    const dispatch = vi.fn(async (name: string, ...args: unknown[]) => fixtures.handlers.get(name)!({ sender: owner }, ...args))
    const bridge = createNativeCanvasBridge({ invoke: dispatch, on: vi.fn(), removeListener: vi.fn() })
    await expect(bridge.openZCodeWorkspace!()).resolves.toEqual({ ok: true })
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(channel)
    expect(openZCodeWorkspace).toHaveBeenCalledExactlyOnceWith()
  })
  it('keeps only task receipts on ordinary continuation turns when passing the asset reference to native runtimes', () => {
    const task = 'a'.repeat(64), assetReference = dramaContinuationReceiptPrefix + JSON.stringify([task])
    expect(parseNativeCanvasRequest({ ...payload, message: '继续', assetReference }).assetReference).toBe(assetReference)
    for (const value of ['unrelated', assetReference + ' and more', dramaContinuationReceiptPrefix + '["not a task"]'])
      expect(parseNativeCanvasRequest({ ...payload, message: '继续', assetReference: value }).assetReference).toBeUndefined()
    expect(parseNativeCanvasRequest({ ...payload, assetReference }).assetReference).toBeUndefined()
  })
  it('opens the Doubao account handoff from the top-level renderer without passing a destination', async () => {
    const openDoubaoAccountSwitcher = vi.fn(async () => ({ ok: true }))
    registerNativeCanvasIpc({ connections: { status: vi.fn(), login: vi.fn(), openDoubaoAccountSwitcher } })
    const channel = 'oxlyc:native-canvas:open-doubao-account-switcher'
    const dispatch = vi.fn(async (name: string, ...args: unknown[]) => fixtures.handlers.get(name)!({ sender: sender() }, ...args))
    const bridge = createNativeCanvasBridge({ invoke: dispatch, on: vi.fn(), removeListener: vi.fn() })
    await expect(bridge.openDoubaoAccountSwitcher()).resolves.toEqual({ ok: true })
    expect(dispatch).toHaveBeenCalledExactlyOnceWith(channel)
    expect(openDoubaoAccountSwitcher).toHaveBeenCalledExactlyOnceWith()
    expect(fixtures.handlers.get(channel)!({ sender: sender(), senderFrame: { parent: {} } })).toMatchObject({ ok: false })
    expect(openDoubaoAccountSwitcher).toHaveBeenCalledOnce()
  })

  it('verifies one existing Doubao canvas receipt read-only without consulting the provider', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-doubao-chat-account-'))
    const projectRoot = vi.fn(() => root), models = vi.fn()
    const key = 'c'.repeat(64), owner = sender()
    const channel = 'oxlyc:native-canvas:verify-doubao-chat-account'
    registerNativeCanvasIpc({ projectRoot, models })
    const verify = (projectId: unknown = 'p', canvasId: unknown = 'c', threadId: unknown = 't', account: unknown = key) =>
      invoke('verify-doubao-chat-account', owner, projectId, canvasId, threadId, account)
    try {
      expect(verify('other')).toBe(false)
      expect(verify('p', 'c', 't', 'c'.repeat(63))).toBe(false)
      expect(verify('p', '\0', 't')).toBe(false)
      expect(verify('p', 'c', {})).toBe(false)
      expect(verify('p', 'c', 'x'.repeat(201))).toBe(false)
      expect(fixtures.handlers.get(channel)!({ sender: owner, senderFrame: { parent: {} } }, 'p', 'c', 't', key)).toBe(false)
      expect(projectRoot).not.toHaveBeenCalled()
      expect(verify()).toBe(false)
      expect(fs.readdirSync(root)).toEqual([])

      const data = { projectRoot: root, projectId: 'p', canvasId: 'c', threadId: 't', agent: 'doubao' as const }
      const store = nativeCanvasSessionStore(data)
      expect(verify()).toBe(false)
      store.write('old-unbound-session', 'tools')
      expect(verify()).toBe(false)
      store.write(`doubao:${key}:1234567890`, 'tools')
      fs.rmdirSync(store.workspace)
      const sessionFile = path.join(path.dirname(store.workspace), 'session.json')
      const original = fs.readFileSync(sessionFile)
      const dispatch = vi.fn(async (name: string, ...args: unknown[]) => fixtures.handlers.get(name)!({ sender: owner }, ...args))
      const bridge = createNativeCanvasBridge({ invoke: dispatch, on: vi.fn(), removeListener: vi.fn() })
      await expect(bridge.verifyDoubaoChatAccount!('p', 'c', 't', key)).resolves.toBe(true)
      expect(dispatch).toHaveBeenCalledExactlyOnceWith(channel, 'p', 'c', 't', key)
      expect(verify('p', 'other-canvas')).toBe(false)
      expect(verify('p', 'c', 'other-thread')).toBe(false)
      expect(verify('p', 'c', 't', 'b'.repeat(64))).toBe(false)
      expect(fs.existsSync(store.workspace)).toBe(false)
      expect(fs.readFileSync(sessionFile)).toEqual(original)
      expect(models).not.toHaveBeenCalled()

      fs.writeFileSync(sessionFile, JSON.stringify({ ...JSON.parse(original.toString('utf8')), projectId: 'foreign' }))
      expect(verify()).toBe(false)
      fs.writeFileSync(sessionFile, '{invalid')
      expect(verify()).toBe(false)
    } finally {
      if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('dopi-doubao-chat-account-')) {
        fs.rmSync(root, { recursive: true, force: true })
      }
    }
  })

  it('looks up the current project through the existing registry without migrating its manifest', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-doubao-chat-account-'))
    const settings = path.join(root, 'settings'), projectRoot = path.join(root, 'project')
    const defaultRoot = path.join(root, 'missing-default-projects')
    vi.stubEnv('OXLYC_SETTINGS_DIR', settings)
    vi.stubEnv('OXLYC_PROJECTS_DIR', defaultRoot)
    const owner = sender(), key = 'c'.repeat(64)
    const verify = () => invoke('verify-doubao-chat-account', owner, 'p', 'c', 't', key)
    registerNativeCanvasIpc()
    try {
      expect(verify()).toBe(false)
      expect(fs.readdirSync(root)).toEqual([])
      fs.mkdirSync(settings)
      fs.mkdirSync(projectRoot)
      fs.writeFileSync(path.join(settings, 'recent-workspaces.json'), JSON.stringify([{ id: 'p', name: 'Project', rootPath: projectRoot, lastOpenedAt: 0 }]))
      fs.writeFileSync(path.join(projectRoot, 'project.json'), JSON.stringify({ id: 'p', name: 'Legacy project' }))
      const store = nativeCanvasSessionStore({ projectRoot, projectId: 'p', canvasId: 'c', threadId: 't', agent: 'doubao' })
      store.write(`doubao:${key}:1234567890`, 'tools')
      expect(verify()).toBe(true)
      expect(fs.readdirSync(path.join(projectRoot, '.oxlyc'))).toEqual(['native-canvas'])
      expect(fs.existsSync(defaultRoot)).toBe(false)
    } finally {
      vi.unstubAllEnvs()
      if (path.dirname(path.resolve(root)) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('dopi-doubao-chat-account-')) {
        fs.rmSync(root, { recursive: true, force: true })
      }
    }
  })

  it('distinguishes missing window ownership from a project switch and invalid conversation details', () => {
    registerNativeCanvasIpc()
    const owner = sender()
    const scope = { ...payload, roleId: canvasNativeAssistantRoleId(payload.canvasId) }
    const reserve = (change: object) => invoke('reserve-turn', owner, { ...scope, ...change })
    expect(() => reserve({ projectId: 'other' })).toThrow('所属项目不一致')
    expect(() => reserve({ projectId: '' })).toThrow('项目编号')
    expect(() => reserve({ canvasId: 'x'.repeat(201) })).toThrow('画布编号')
    for (const operationCanvasId of [null, payload.canvasId, ' ', 'x'.repeat(201), 'bad\0id'])
      expect(() => reserve({ operationCanvasId })).toThrow('无法确认之前的画布')
    expect(() => reserve({ threadId: 'bad\0id' })).toThrow('对话编号')
    expect(() => reserve({ roleId: 'director' })).toThrow('助手身份')
    expect(() => fixtures.handlers.get('oxlyc:native-canvas:reserve-turn')!(
      { sender: owner, senderFrame: { parent: {} } }, scope)).toThrow('主窗口')
    owner.getURL = () => 'file:///app/index.html?step=g#/studio'
    expect(() => reserve({})).toThrow('窗口未关联项目')
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
  })

  it('expires unused start reservations and revokes them on document replacement', () => {
    vi.useFakeTimers()
    const owner = sender()
    registerNativeCanvasIpc()
    const scope = { ...payload, roleId: canvasNativeAssistantRoleId(payload.canvasId) }
    expect(() => invoke('reserve-turn', owner, { ...scope, projectId: 'other' })).toThrow('当前项目')
    const expired = invoke('reserve-turn', owner, scope)
    vi.advanceTimersByTime(10 * 60_000)
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
    expect(() => invoke('start', owner, { ...payload, canvasTurnToken: expired })).toThrow('启动凭据')
    const tokens = Array.from({ length: 128 }, () => invoke('reserve-turn', owner, scope))
    expect(() => invoke('reserve-turn', owner, scope)).toThrow('等待启动')
    expect(owner.listenerCount('did-start-navigation')).toBe(1)
    owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: owner.getURL() })
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
    expect(() => invoke('start', owner, { ...payload, canvasTurnToken: tokens[0] })).toThrow('启动凭据')
  })
  it.each(NATIVE_CANVAS_AGENTS)('starts the prepared %s turn on A after switching to B and stops only B', async agent => {
    const owner = sender()
    const inputs = new Map<string, NativeCanvasTurnInput>()
    const run = async (input: NativeCanvasTurnInput) => {
      inputs.set(input.projectId, input)
      await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
      return { text: '' }
    }
    registerNativeCanvasIpc({ runtimes: { [agent]: run }, projectRoot: id => 'C:/' + id, models: async () => status, resolveSkills: () => [] })
    const canvasTurnToken = invoke('reserve-turn', owner, { ...payload, roleId: canvasNativeAssistantRoleId(payload.canvasId, agent) })
    owner.getURL = () => 'file:///app/index.html#/studio?projectId=q'
    owner.emit('did-start-navigation', { isSameDocument: true, isMainFrame: true, url: owner.getURL() })
    expect(() => invoke('start', owner, { ...payload, agent })).toThrow('当前窗口')
    expect(() => invoke('start', sender(2), { ...payload, agent, canvasTurnToken })).toThrow('启动凭据')
    expect(() => invoke('start', owner, { ...payload, agent, canvasTurnToken, threadId: 'wrong' })).toThrow('启动凭据')
    invoke('start', owner, { ...payload, agent, canvasTurnToken })
    expect(() => invoke('start', owner, { ...payload, agent, canvasTurnToken })).toThrow('启动凭据')
    invoke('start', owner, { ...payload, agent, projectId: 'q', requestId: 'run-on-q' })
    await vi.waitFor(() => expect(inputs.size).toBe(2))
    invoke('cancel', owner, { sessionId: 'run-on-q' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('q')).toBe(false))
    expect(inputs.get('p')!.signal.aborted).toBe(false)
    inputs.get('p')!.onEvent({ type: 'content-delta', delta: 'A' })
    expect(owner.send).toHaveBeenLastCalledWith('oxlyc:native-canvas:event', { sessionId: payload.requestId, event: { type: 'content-delta', delta: 'A' } })
    invoke('cancel', owner, { sessionId: payload.requestId })
  })
  it('carries the selected desktop Doubao account into the turn and rejects invalid or misplaced bindings', async () => {
    const run = vi.fn(async () => ({ text: 'ok' })), account = 'a'.repeat(64)
    registerNativeCanvasIpc({ runtimes: { doubao: run }, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => status })
    expect(() => parseNativeCanvasRequest({ ...payload, agent: 'doubao', expectedDoubaoAccount: 'other' })).toThrow('账号标识')
    expect(() => parseNativeCanvasRequest({ ...payload, agent: 'codex', expectedDoubaoAccount: account })).toThrow('账号标识')
    invoke('start', sender(), { ...payload, agent: 'doubao', expectedDoubaoAccount: account })
    await vi.waitFor(() => expect(run).toHaveBeenCalledWith(expect.objectContaining({ expectedDoubaoAccount: account })))
  })
  it.each(['codex', 'workbuddy'] as const)('runs a second %s chat in the same window and stops each conversation independently', async secondAgent => {
    const owner = sender(), inputs = new Map<string, NativeCanvasTurnInput>()
    const run = async (input: NativeCanvasTurnInput) => {
      inputs.set(input.threadId, input)
      await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
      return { text: '' }
    }
    registerNativeCanvasIpc({ runtimes: { codex: run, workbuddy: run }, projectRoot: () => 'C:/project',
      models: async () => status, resolveSkills: () => [] })
    invoke('start', owner, payload)
    invoke('start', owner, { ...payload, agent: secondAgent, threadId: 'another-chat', requestId: 'second-request' })
    expect(() => invoke('start', owner, { ...payload, requestId: 'duplicate-turn' })).toThrow('上一条消息')
    await vi.waitFor(() => expect(inputs.size).toBe(2))
    invoke('cancel', owner, { sessionId: payload.requestId })
    await vi.waitFor(() => expect(invoke('usage', owner, {})).toEqual([{ agent: secondAgent, purpose: 'canvas' }]))
    const second = inputs.get('another-chat')!
    expect(second.signal.aborted).toBe(false)
    second.onEvent({ type: 'runtime-status', label: 'second chat running' })
    expect(owner.send).toHaveBeenLastCalledWith('oxlyc:native-canvas:event', { sessionId: 'second-request', event: { type: 'runtime-status', label: 'second chat running' } })
    invoke('cancel', owner, { sessionId: 'second-request' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
  })
  it.each(NATIVE_CANVAS_AGENTS)('exposes scoped references and an index instead of command approvals to %s', async agent => {
    const nativeEntry = ['workbuddy', 'gemini', 'trae', 'codex'].includes(agent)
    const owner = sender(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-writing-scope-'))
    const id = 'writing-bound:' + 'f'.repeat(64), body = '只按 references/look.md 写词'
    const request = { ...payload, agent, threadId: 'drama-draft-' + crypto.randomUUID(), skillIds: [id] }
    fs.mkdirSync(path.join(root, 'references'))
    fs.writeFileSync(path.join(root, 'SKILL.md'), body)
    fs.writeFileSync(path.join(root, 'references/look.md'), '模板须从包里读取')
    let consume = false
    const run = async (input: NativeCanvasTurnInput) => {
      expect(input.hostContext).toContain('references/look.md')
      expect(input.hostContext).not.toContain('模板须从包里读取')
      expect(input.hostContext).not.toContain(root)
      expect(await input.onApproval({ id: 'additional', kind: 'command', description: 'find files' })).toBe(false)
      expect(!input.execution).toBe(nativeEntry)
      expect(input.execution?.instructions ?? '').not.toContain(body)
      expect(input.execution?.instructions ?? '').not.toContain('模板须从包里读取')
      const client = input.execution?.mcpClient ?? assetPreviewTools(input, () => { throw new Error('not a canvas request') })
      const tools = await client.listTools()
      expect(tools.map(tool => tool.name)).toEqual(['oxlyc_read_draft_skill', 'oxlyc_count_prompt_characters'])
      const read = async (path: string, options: { offset?: number; limit?: number } = {}) => {
        const result = await client.callTool(tools[0].name, { path, ...options })
        return JSON.parse(result.content![0].text!)
      }
      expect((await read('.')).files).toContainEqual(expect.objectContaining({ path: 'references/look.md' }))
      await expect(read('../secret')).rejects.toThrow('相对路径')
      const start = await read('SKILL.md', { limit: 2 })
      if (!consume) return { text: 'guessed' }
      const rest = await read('SKILL.md', { offset: start.nextOffset })
      expect(start.content + rest.content).toBe(body)
      const ref = await read('references/look.md')
      return { text: ref.content }
    }
    try {
      registerNativeCanvasIpc({ runtimes: { [agent]: run }, resolveSkills: () => [{
        id, name: 'writing-test', path: path.join(root, 'SKILL.md'), resourceNames: ['SKILL.md', 'references/look.md'] }],
        projectRoot: () => root, models: async () => status })
      if (!nativeEntry) {
        invoke('start', owner, request)
        await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'error', message: expect.stringContaining('尚未完整读取') }))
      }
      consume = true
      invoke('start', owner, { ...request, requestId: 'opened' })
      await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: '模板须从包里读取' } }))
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
  it('reads each package by ID only inside the live two-Skill breakdown lease', async () => {
    const owner = sender(), root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-paired-skills-'))
    const draftToken = beginDramaDraft('p', owner as unknown as WebContents)
    const ids = ['builtin:drama-master-table-1.7.1', 'writing-bound:' + 'a'.repeat(64)]
    const request = { ...payload, skillIds: ids, threadId: 'drama-draft-' + crypto.randomUUID(), draftToken }
    const skills = ids.map((id, index) => {
      const name = index ? 'writing-test' : 'drama-master-table', folder = path.join(root, name)
      fs.mkdirSync(path.join(folder, 'references'), { recursive: true })
      fs.writeFileSync(path.join(folder, 'SKILL.md'), 'Read references/rule.md')
      fs.writeFileSync(path.join(folder, 'references/rule.md'), name + ' secret')
      return { id, name, path: path.join(folder, 'SKILL.md') }
    })
    const run = vi.fn(async (input: NativeCanvasTurnInput) => {
      const scope = input.execution!, client = scope.mcpClient
      expect(scope.instructions).not.toContain(' secret')
      const [tool] = await client.listTools()
      expect(tool.inputSchema).toMatchObject({ required: ['skillId', 'path'], properties: { skillId: { enum: ids } } })
      for (const skill of skills) {
        const result = await client.callTool(tool.name, { skillId: skill.id, path: 'references/rule.md' })
        expect(JSON.parse(result.content![0].text!)).toMatchObject({ content: skill.name + ' secret' })
      }
      await expect(client.callTool(tool.name, { path: 'SKILL.md' })).rejects.toThrow('本次拆解')
      await expect(client.callTool(tool.name, { skillId: 'other', path: 'SKILL.md' })).rejects.toThrow('本次拆解')
      return { text: 'both packages read' }
    })
    try {
      registerNativeCanvasIpc({ run, resolveSkills: () => skills, projectRoot: () => root, models: async () => status })
      expect(() => invoke('start', owner, { ...request, draftToken: undefined })).toThrow('Skill')
      expect(() => invoke('start', owner, { ...request, threadId: 'canvas' })).toThrow('Skill')
      expect(() => invoke('start', owner, { ...request, skillIds: ids.toReversed() })).toThrow('Skill')
      expect(() => invoke('start', owner, { ...request, draftToken: 'other' })).toThrow('失效')
      invoke('start', owner, request)
      await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: 'both packages read' } }))
    } finally {
      endDramaDraft('p', owner.id, draftToken)
      fs.rmSync(root, { recursive: true, force: true })
    }
  })
  it('checks availability again when another window starts using the selected client', async () => {
    const owner = sender(), another = sender(2)
    const run = async (input: NativeCanvasTurnInput) => {
      await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
      return { text: '' }
    }
    registerNativeCanvasIpc({ runWorkBuddy: run, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    const draftToken = beginDramaDraft('p', owner as unknown as WebContents)
    try {
      invoke('start', another, { ...payload, agent: 'workbuddy' })
      expect(() => invoke('start', owner, { ...payload, agent: 'workbuddy', requestId: 'draft', threadId: 'drama-draft-' + crypto.randomUUID(), draftToken })).toThrow('空闲')
    } finally {
      endDramaDraft('p', owner.id, draftToken)
      invoke('cancel', another, { sessionId: payload.requestId })
    }
  })
  it.each(['codex', 'workbuddy', 'qoder', 'gemini', 'doubao', 'trae', 'minimax', 'traedesktop', 'zcode'] as const)(
    'runs a %s project-owned draft alongside the canvas and cancels only its own session', async agent => {
      const owner = sender(), other = sender(2)
      const calls: NativeCanvasTurnInput[] = []
      const threadId = 'drama-draft-' + crypto.randomUUID()
      const run = async (input: NativeCanvasTurnInput) => {
        calls.push(input)
        await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
        return { text: 'late result' }
      }
      registerNativeCanvasIpc({ models: async () => status, projectRoot: () => 'C:/project',
        resolveSkills: () => [{ id: 'skill', name: 'drama-master-table', path: 'unused' }], runtimes: { codex: run, [agent]: run } })
      invoke('start', owner, { ...payload, agent: 'codex' })
      const draftToken = beginDramaDraft('p', owner as unknown as WebContents)
      const draft = { ...payload, agent, requestId: 'segment', threadId, draftToken }
      try {
        expect(() => invoke('start', other, draft)).toThrow('失效')
        expect(() => invoke('start', owner, { ...draft, draftToken: 'wrong' })).toThrow('失效')
        expect(() => invoke('start', owner, { ...draft, threadId: 'normal-thread' })).toThrow('令牌')
        invoke('start', owner, draft)
        if (agent !== 'codex') {
          expect(() => invoke('start', other, { ...payload, agent, requestId: 'second-window' })).toThrow('空闲')
        }
        expect(() => invoke('start', owner, { ...draft, requestId: 'duplicate-segment' })).toThrow('上一段')
        await vi.waitFor(() => expect(calls).toHaveLength(2))
        const canvas = calls.find(input => !input.execution)!
        const segment = calls.find(input => input.scope === 'drama')!
        expect(segment).not.toHaveProperty('draftToken')
        expect((await segment.execution!.mcpClient.listTools()).map(tool => tool.name)).toEqual(['oxlyc_read_draft_skill'])
        await expect(segment.execution!.mcpClient.callTool('oxlyc_generate', {})).rejects.toThrow('仅能读取')
        expect(await segment.onApproval({ id: 'command', kind: 'command', description: 'shell' })).toBe(false)
        expect(invoke('usage', owner, {})).toEqual([{ agent: 'codex', purpose: 'canvas' }, { agent, purpose: 'drama' }])
        expect(invoke('usage', sender(2, 'file:///app/#/studio?projectId=b'), {})).toEqual(invoke('usage', owner, {}))
        expect(invoke('usage', sender(2, 'file:///app/'), {})).toEqual([])
        endDramaDraft('p', owner.id, draftToken)
        await vi.waitFor(() => expect(invoke('usage', owner, {})).toEqual([{ agent: 'codex', purpose: 'canvas' }]))
        expect(segment.signal.aborted).toBe(true)
        expect(canvas.signal.aborted).toBe(false)
        expect(events(owner)).toContainEqual({ type: 'result', result: { text: '' } })
        invoke('cancel', owner, { sessionId: payload.requestId })
      } finally { endDramaDraft('p', owner.id, draftToken) }
    })
  it.each(['workbuddy', 'qoder', 'minimax'] as const)('passes exact context tiers to %s and blocks unadvertised tiers before running', async agent => {
    const owner = sender(), run = vi.fn(async () => ({ text: 'ok' }));
    registerNativeCanvasIpc({ runWorkBuddy: run, runtimes: { qoder: run, minimax: run }, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Current', contextWindow: { options: [300_000, 1_000_000] } }] }) });
    invoke('start', owner, { ...payload, agent, contextWindow: 1_000_000 });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ contextWindow: 1_000_000 }));
    invoke('start', owner, { ...payload, agent, contextWindow: 600_000 });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(run).toHaveBeenCalledOnce();
    expect(events(owner).at(-1)).toMatchObject({ type: 'error', message: expect.stringContaining('上下文') });
  })
  it.each(['minimax', 'workbuddy'] as const)('restores the advertised %s window and effort when resuming without overrides', async agent => {
    const owner = sender(), run = vi.fn(async () => ({ text: 'ok' }));
    registerNativeCanvasIpc({ runWorkBuddy: run, runtimes: { minimax: run }, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Current', contextWindow: { options: [400_000, 1_000_000], defaultTokens: 400_000 },
        reasoningEfforts: ['high', 'low'], defaultReasoningEffort: 'high' }] }) });
    invoke('start', owner, { ...payload, agent });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ contextWindow: 400_000, reasoningEffort: 'high' }));
  })
  it('rejects malformed or unsupported context overrides at the bridge boundary', () => {
    for (const contextWindow of [-1, 0, 1.5, '1000000', NaN, Infinity]) expect(() => parseNativeCanvasRequest({ ...payload, agent: 'workbuddy', contextWindow })).toThrow('无效');
    expect(() => parseNativeCanvasRequest({ ...payload, agent: 'codex', contextWindow: 1_000_000 })).toThrow('尚未开放');
  })
  it('routes the ZCode install button to a single desktop installer job visible to another window', async () => {
    const { installZCodeDesktop } = await import('./zcodeInstaller')
    const installation = await import('./zcodeInstallation')
    const discover = vi.spyOn(installation, 'discoverZCodeInstallation').mockResolvedValueOnce(null)
      .mockResolvedValue({ desktopPath: 'C:/fixture/ZCode.exe', command: 'node', args: [], env: {} })
    vi.stubEnv('OXLYC_ZCODE_DESKTOP_PATH', '')
    try {
      registerNativeCanvasIpc()
      const owner = sender(1), viewer = sender(2)
      const snapshot = () => invoke('client-setup', viewer, undefined)
      vi.mocked(installZCodeDesktop).mockImplementationOnce(async report => {
        report({ phase: 'verifying' })
        expect(snapshot()).toMatchObject({ clients: { zcode: { progress: { phase: 'verifying' }, installed: false } } })
      })
      const job = invoke('install-client', owner, 'zcode', 'install')
      expect(invoke('install-client', viewer, 'zcode', 'install')).toBe(job)
      await job
      expect(installZCodeDesktop).toHaveBeenCalledExactlyOnceWith(expect.any(Function))
      expect(snapshot()).toMatchObject({ clients: { zcode: { installed: true, changed: { action: 'install' } } } })
    } finally {
      discover.mockRestore()
      vi.unstubAllEnvs()
    }
  })
  it('keeps setup inspection separate from explicit verification and validates the client identity', async () => {
    const connections = { status: vi.fn(async () => ({ installed: false, authState: 'unknown' as const, message: '' })),
      login: vi.fn(async () => ({ ok: true })) }
    registerNativeCanvasIpc({ connections })
    await invoke('connection-status', sender(), 'minimax')
    expect(connections.status).toHaveBeenLastCalledWith('minimax', false)
    await invoke('connection-status', sender(), 'minimax', 'true')
    expect(connections.status).toHaveBeenLastCalledWith('minimax', false)
    await invoke('connection-status', sender(), 'minimax', true)
    expect(connections.status).toHaveBeenLastCalledWith('minimax', true)
    await invoke('login', sender(), 'workbuddy')
    expect(connections.login).toHaveBeenCalledExactlyOnceWith('workbuddy')
    expect(() => invoke('login', sender(), 'custom-command')).toThrow('明确选择')
    expect(() => invoke('login', sender(), undefined)).toThrow('明确选择')
    expect(connections.login).toHaveBeenCalledTimes(1)
    expect(() => invoke('install-client', sender(), 'custom-url', 'install')).toThrow('无效')
    expect(() => invoke('install-client', sender(), 'minimax', 'run-command')).toThrow('无效')
    expect(() => invoke('install-client', sender(), 'zcode', 'update')).toThrow('无效')
    expect(() => invoke('install-client', sender(), 'traedesktop', 'update')).toThrow('无效')
    expect(() => invoke('refresh-clients', sender(), 'custom-command')).toThrow('无效')
    expect(() => fixtures.handlers.get('oxlyc:native-canvas:refresh-clients')!(
      { sender: sender(), senderFrame: { parent: {} } }, 'codex')).toThrow('无效')
    expect(() => fixtures.handlers.get('oxlyc:native-canvas:install-client')!(
      { sender: sender(), senderFrame: { parent: {} } }, 'zcode', 'install')).toThrow('无效')
    expect(() => invoke('login', sender(), 'minimax', '--extra')).toThrow('登录地区')
    await invoke('login', sender(), 'minimax', 'global')
    expect(connections.login).toHaveBeenLastCalledWith('minimax', 'global')
  })
  it.each(NATIVE_CANVAS_AGENTS)('carries current-project attachments into the %s turn', async agent => {
    const owner = sender(), run = vi.fn(async (..._args: unknown[]) => ({ text: 'ok' }))
    const attachment = { id: 'sql-1', fileName: 'schema.sql', contentType: 'application/sql', kind: 'file',
      url: 'oxlyc-local://asset/p/assets/upload/schema.sql', source: { projectId: 'p', canvasId: 'c', nodeId: 'node' } }
    registerNativeCanvasIpc({ runtimes: { [agent]: run }, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    const document = { ...attachment, id: 'old', fileName: '提纲.md', contentType: 'text/markdown' }
    invoke('start', owner, { ...payload, agent, attachments: [attachment], priorDocuments: [document], assetFeedback: 'inspect', assetReference: '本版原始人物用词' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    const turn = run.mock.calls[0][0] as NativeCanvasTurnInput
    expect(turn.attachments).toEqual([attachment])
    expect(turn.priorDocuments?.[0].id).toMatch(/^document-/)
    expect(turn.hostContext).toContain('本版原始人物用词')
    if (agent === 'codex') {
      expect(turn.hostContext).not.toContain(attachment.id)
      expect(turn.hostContext).not.toContain(turn.priorDocuments![0].id)
    } else {
      expect(turn.hostContext).toContain(attachment.id)
      expect(turn.hostContext).toContain(turn.priorDocuments![0].id)
      expect(turn.hostContext).toContain('提纲.md')
      expect(turn.hostContext).toContain('oxlyc_read_chat_attachment')
    }
    expect(turn.message).toBe(payload.message)
    for (const invalid of [{ ...attachment, url: 'oxlyc-local://asset/other/assets/file.sql' },
      { ...attachment, source: { ...attachment.source, canvasId: 'other' } }, { ...attachment, url: 'file:///C:/private' }]) {
      expect(() => parseNativeCanvasRequest({ ...payload, attachments: [invalid] })).toThrow()
    }
  })
  it('pins a verified executable to its turn and ignores a supplied executable path', async () => {
    const run = vi.fn(async (_turn: NativeCanvasTurnInput) => ({ text: 'ok' }))
    fixtures.models.mockResolvedValue({ ok: true, status: { ...status, resolvedPath: 'verified.exe', modelOptions: status.models } })
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', sender(), { ...payload, codexExecutable: 'untrusted.exe' })
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    expect(run.mock.calls[0][0].codexExecutable).toBe('verified.exe')
  })
  it('roundtrips imported Skill labels through the desktop bridge and rejects invalid calls', async () => {
    registerNativeCanvasIpc()
    const owner = sender(), id = 'user:00000000-0000-0000-0000-000000000001'
    const channel = 'oxlyc:native-canvas:rename-skill'
    const dispatch = vi.fn(async (name: string, ...args: unknown[]) => fixtures.handlers.get(name)!({ sender: owner }, ...args))
    const bridge = createNativeCanvasBridge({ invoke: dispatch, on: vi.fn(), removeListener: vi.fn() })
    const expected = { id, name: 'original', displayName: '我的分镜', description: '', hasScripts: true, source: 'user' as const }
    vi.mocked(renameNativeCanvasSkill).mockReturnValueOnce(expected)
    expect(await bridge.renameSkill(id, '我的分镜')).toEqual(expected)
    expect(dispatch).toHaveBeenCalledWith(channel, id, '我的分镜')
    expect(() => invoke('rename-skill', owner, id, {})).toThrow('显示名称')
    expect(() => invoke('rename-skill', owner, {}, 'test')).toThrow('标识')
    expect(() => fixtures.handlers.get(channel)!({ sender: owner, senderFrame: { parent: {} } }, id, 'test')).toThrow('主窗口')
    expect(renameNativeCanvasSkill).toHaveBeenCalledOnce()
  })

  it('exposes imported Skill deletion without changing chat messages', () => {
    registerNativeCanvasIpc()
    invoke('delete-skill', sender(), 'user:00000000-0000-0000-0000-000000000001')
    expect(deleteNativeCanvasSkill).toHaveBeenCalledWith('user:00000000-0000-0000-0000-000000000001')
    expect(() => invoke('delete-skill', sender(), {})).toThrow('标识')
  })
  it('owns and deduplicates native steering without changing the model or starting another runtime', async () => {
    const owner = sender(), steer = vi.fn(async () => {});
    let finish!: () => void;
    const run = vi.fn(async input => { input.onSteerReady(steer); await new Promise<void>(resolve => { finish = resolve; input.signal.addEventListener('abort', resolve, { once: true }); }); return { text: 'ok' } });
    registerNativeCanvasIpc({ run, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] });
    invoke('start', owner, payload);
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'steer-availability', available: true }));
    const message = { sessionId: payload.requestId, messageId: 'message-2', text: '保留原台词' };
    expect(() => invoke('steer', sender(2), message)).toThrow('其他窗口');
    expect(() => invoke('steer', owner, { ...message, mode: 'interrupt' })).toThrow('补充方式已变化');
    await Promise.all([invoke('steer', owner, message), invoke('steer', owner, message)]);
    expect(steer).toHaveBeenCalledExactlyOnceWith('message-2', '保留原台词');
    expect(run).toHaveBeenCalledOnce();
    expect(() => invoke('steer', owner, { ...message, text: '不同内容' })).toThrow('不能变化');
    finish();
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(() => invoke('steer', owner, { ...message, messageId: 'late' })).toThrow('本轮已结束');
  })
  it('serializes confirmation and lets a manually retried message recover after rejection', async () => {
    const owner = sender(), steer = vi.fn(async () => {}).mockRejectedValueOnce(new Error('追加被拒绝'))
    let finish!: () => void
    const run = vi.fn(async input => {
      input.onSteerReady(steer)
      await new Promise<void>(resolve => { finish = resolve })
      return { text: 'ok' }
    })
    registerNativeCanvasIpc({ run, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'steer-availability', available: true }))
    const message = { sessionId: payload.requestId, messageId: 'original', text: '补充一句' }
    const attempt = invoke('steer', owner, message)
    expect(invoke('steer', owner, message)).toBe(attempt)
    expect(() => invoke('steer', owner, { ...message, messageId: 'other' })).toThrow('等待确认')
    await expect(attempt).rejects.toThrow('追加被拒绝')
    expect(steer).toHaveBeenCalledOnce()
    await invoke('steer', owner, message)
    await invoke('steer', owner, message)
    expect(steer).toHaveBeenCalledTimes(2)
    finish()
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
  })
  it('rejects an advertised but unavailable model before starting its native runtime', async () => {
    const owner = sender(), run = vi.fn()
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Rejected', unavailableReason: 'Client rejected model selection' }] }) })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(run).not.toHaveBeenCalled()
    expect(events(owner)).toContainEqual({ type: 'error', message: 'Codex：Client rejected model selection' })
  })
  it('reuses model metadata unless refresh is explicitly requested', async () => {
    const owner = sender(), models = vi.fn(async () => status)
    registerNativeCanvasIpc({ models })
    await invoke('models', owner, 'minimax')
    await invoke('models', owner, 'minimax', false)
    await invoke('models', owner, 'minimax', true)
    expect(models.mock.calls).toEqual([[false, 'minimax'], [false, 'minimax'], [true, 'minimax']])
  })
  it.each(['codex', 'workbuddy'] as const)('passes a supported explicit reasoning level to %s without changing it', async agent => {
    const owner = sender(), run = vi.fn(async () => ({ text: 'ok' }));
    registerNativeCanvasIpc({ run, runWorkBuddy: run, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Current', reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'low' }] }) });
    invoke('start', owner, { ...payload, agent, reasoningEffort: 'low' });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ model: 'available', reasoningEffort: 'low' }));
  })
  it.each([undefined, ['high']])('rejects an explicit effort for unknown/high-only capabilities: %j', async reasoningEfforts => {
    const owner = sender(), run = vi.fn();
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [], models: async () => ({ ...status,
      models: [{ id: 'available', name: 'Current', reasoningEfforts }] }) });
    invoke('start', owner, { ...payload, reasoningEffort: 'low' });
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false)); expect(run).not.toHaveBeenCalled();
    expect(events(owner).some(event => event.type === 'error' && /推理强度/.test(event.message))).toBe(true);
  })
  it.each([null, 1, '', ' high', 'high\0'])('rejects malformed effort %j', reasoningEffort => {
    expect(() => parseNativeCanvasRequest({ ...payload, reasoningEffort })).toThrow();
  })
  it('routes Workbuddy models, selected skills and turns without invoking Codex', async () => {
    const owner = sender(), codex = vi.fn(), workbuddy = vi.fn(async () => ({ text: 'Workbuddy 完成' }))
    const models = vi.fn(async () => status)
    const skills = [{ id: 'user:sample', name: 'my-skill', path: 'C:/isolated/SKILL.md' }]
    registerNativeCanvasIpc({ run: codex, runWorkBuddy: workbuddy, models, projectRoot: () => 'C:/project', resolveSkills: () => skills })
    await invoke('models', owner, 'workbuddy')
    expect(models).toHaveBeenLastCalledWith(false, 'workbuddy')
    invoke('start', owner, { ...payload, agent: 'workbuddy' })
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: 'Workbuddy 完成' } }))
    expect(workbuddy).toHaveBeenCalledWith(expect.objectContaining({ agent: 'workbuddy', model: 'available', skills }))
    expect(codex).not.toHaveBeenCalled()
    expect(models).toHaveBeenLastCalledWith(false, 'workbuddy')
    expect(() => parseNativeCanvasRequest({ ...payload, agent: 'unknown' })).toThrow('尚未接入')
    expect(() => invoke('models', owner, 'unknown')).toThrow('尚未接入')
  })
  it.each(['qoder', 'gemini', 'doubao', 'trae', 'minimax', 'traedesktop', 'zcode'] as const)('routes %s only to its own model inventory and runtime with turn-scoped Skill', async agent => {
    const owner = sender(), codex = vi.fn(), workbuddy = vi.fn(), run = vi.fn(async () => ({ text: `${agent} result` }))
    const models = vi.fn(async () => status)
    const skills = [{ id: 'user:sample', name: 'my-skill', path: 'C:/isolated/SKILL.md' }]
    registerNativeCanvasIpc({ run: codex, runWorkBuddy: workbuddy, runtimes: { [agent]: run }, models, projectRoot: () => 'C:/project', resolveSkills: () => skills })
    await invoke('models', owner, agent)
    invoke('start', owner, { ...payload, agent })
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: `${agent} result` } }))
    expect(models.mock.calls).toEqual([[false, agent], [false, agent]])
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ agent, message: payload.message, model: 'available', projectId: 'p', canvasId: 'c', threadId: 't', skills }))
    expect(codex).not.toHaveBeenCalled(); expect(workbuddy).not.toHaveBeenCalled()
  })
  it('reads the Workbuddy inventory from its account and keeps its model default', async () => {
    const owner = sender()
    fixtures.workbuddyStatus.mockResolvedValue({ ...status, modelOptions: status.models, model: 'available' })
    registerNativeCanvasIpc()
    expect(await invoke('models', owner, 'workbuddy')).toMatchObject({ models: [{ id: 'available', isDefault: true }] })
    expect(fixtures.workbuddyStatus).toHaveBeenCalledWith(false, {}, false)
    expect(fixtures.models).not.toHaveBeenCalled()
    expect(fixtures.status).not.toHaveBeenCalled()
  })
  it('passes the unchanged request and selected skills directly to native runtime', async () => {
    const owner = sender()
    const run = vi.fn(async input => { input.onEvent({ type: 'content-delta', delta: '完成' }); return { text: '完成' } })
    const skills = [{ id: 'builtin:canvas-organize', name: 'canvas-organize', path: 'C:/isolated/SKILL.md' }]
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => skills })
    expect(invoke('start', owner, payload)).toEqual({ sessionId: payload.requestId })
    expect(events(owner)[0]).toEqual({ type: 'runtime-status', label: '正在检查 Codex 账号和模型' })
    expect(hasNativeCanvasWork('p')).toBe(true)
    await vi.waitFor(() => expect(events(owner)).toContainEqual({ type: 'result', result: { text: '完成' } }))
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ message: payload.message, model: 'available', skills,
      projectId: 'p', canvasId: 'c', threadId: 't' }))
    expect(owner.listenerCount('destroyed')).toBe(0)
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
  })
  it('reuses the account snapshot, refreshes the model list on expiry, and honors manual refreshes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const owner = sender(), run = vi.fn(async () => ({ text: '完成' }))
    let inventory = { ...status, modelOptions: status.models }
    fixtures.status.mockImplementation(async () => inventory)
    fixtures.models.mockImplementation(async () => ({ ok: true, status: inventory }))
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    await invoke('models', owner, undefined, true)
    for (const requestId of ['first', 'second']) {
      invoke('start', owner, { ...payload, requestId })
      await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    }
    expect(run).toHaveBeenCalledTimes(2)
    expect(fixtures.models).toHaveBeenCalledTimes(1)
    expect(fixtures.status.mock.calls).toEqual([[{}, false, true], [{}, false, true]])
    vi.setSystemTime(Date.now() + 5 * 60_000 + 1)
    invoke('start', owner, { ...payload, requestId: 'after-expiry' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(fixtures.status).toHaveBeenCalledTimes(2)
    expect(fixtures.models.mock.calls).toEqual([[true], [false]])
    expect(run).toHaveBeenCalledTimes(3)
    inventory = { ...inventory, models: [], modelOptions: [{ id: 'replacement', name: 'Replacement' }] }
    await invoke('models', owner, undefined, true)
    invoke('start', owner, { ...payload, requestId: 'removed-selection' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(run).toHaveBeenCalledTimes(3)
    expect(events(owner)).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringContaining('模型不可用') }))
  })
  it('loads a missing inventory once and never uses it after the service reports logout or route change', async () => {
    const owner = sender(), run = vi.fn(async () => ({ text: '' }))
    fixtures.status.mockResolvedValue({ ...status, modelOptions: [] })
    fixtures.models.mockResolvedValue({ ok: true, status: { ...status, modelOptions: status.models } })
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(fixtures.models).toHaveBeenCalledExactlyOnceWith(false)
    fixtures.status.mockResolvedValue({ ...status, loggedIn: false, message: '请重新登录', modelOptions: [] })
    invoke('start', owner, { ...payload, requestId: 'logged-out' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(run).toHaveBeenCalledTimes(1)
    expect(events(owner)).toContainEqual({ type: 'error', message: expect.stringContaining('请重新登录') })
    expect(fixtures.models).toHaveBeenCalledTimes(1)
  })
  it('stops during preflight immediately and ignores a late response after a new request starts', async () => {
    const owner = sender(), run = vi.fn(async () => ({ text: '新回合' }))
    let finishProbe!: (value: typeof status) => void
    const models = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finishProbe = resolve }))
      .mockResolvedValue(status)
    registerNativeCanvasIpc({ run, models, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', owner, payload)
    invoke('cancel', owner, { sessionId: payload.requestId })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(events(owner)).toContainEqual({ type: 'result', result: { text: '' } })
    invoke('start', owner, { ...payload, requestId: 'new-after-cancel' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    finishProbe(status)
    await Promise.resolve()
    expect(run).toHaveBeenCalledTimes(1)
    expect(run.mock.calls[0][0]).toMatchObject({ requestId: 'new-after-cancel' })
    expect(events(owner).some(event => event.type === 'error')).toBe(false)
  })
  it('acknowledges a requested scope handover only after the previous runtime releases the conversation', async () => {
    let finish!: () => void
    const run = vi.fn(async () => {
      await new Promise<void>(resolve => { finish = resolve })
      return { text: '' }
    })
    const owner = sender()
    registerNativeCanvasIpc({ run, models: async () => status, projectRoot: () => 'C:/project', resolveSkills: () => [] })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
    const receipt = Promise.resolve(invoke('cancel', owner, { sessionId: payload.requestId, waitForRelease: true }))
    const acknowledged = vi.fn()
    void receipt.then(acknowledged)
    await Promise.resolve()
    expect(acknowledged).not.toHaveBeenCalled()
    expect(hasNativeCanvasWork('p')).toBe(true)
    finish()
    await receipt
    expect(hasNativeCanvasWork('p')).toBe(false)
  })
  it('bounds a stalled preflight and releases its session without starting a late turn', async () => {
    vi.useFakeTimers()
    const owner = sender(), run = vi.fn()
    let finishProbe!: (value: typeof status) => void
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: () => new Promise(resolve => { finishProbe = resolve }) })
    invoke('start', owner, payload)
    await vi.advanceTimersByTimeAsync(50_000)
    expect(hasNativeCanvasWork('p')).toBe(false)
    expect(events(owner)).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringContaining('检查 Codex 账号和模型超时') }))
    finishProbe(status)
    await Promise.resolve()
    expect(run).not.toHaveBeenCalled()
    expect(owner.listenerCount('destroyed')).toBe(0)
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
  })
  it('rejects cross-project starts and does not run unavailable models', async () => {
    const owner = sender(), run = vi.fn()
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status })
    expect(() => invoke('start', owner, { ...payload, projectId: 'other' })).toThrow('当前窗口')
    invoke('start', owner, { ...payload, model: 'removed-model' })
    await vi.waitFor(() => expect(events(owner)).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringContaining('模型不可用') })))
    expect(run).not.toHaveBeenCalled()
  })
  it.each(NATIVE_CANVAS_AGENTS)('declines native file and command permissions for ordinary %s canvas work', async agent => {
    const owner = sender(), decisions: boolean[] = []
    const run = vi.fn(async input => {
      decisions.push(await input.onApproval({ id: 'native-command', kind: 'command', description: '执行任务脚本' }))
      decisions.push(await input.onApproval({ id: 'native-file', kind: 'file', description: '写入本轮输出' }))
      return { text: '完成' }
    })
    registerNativeCanvasIpc({ runtimes: { [agent]: run }, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    invoke('start', owner, { ...payload, agent, scope: 'music', execution: { instructions: 'injected' }, nativePermissionMode: 'interactive' })
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(decisions).toEqual([false, false])
    expect(run.mock.calls[0][0].nativePermissionMode).toBeUndefined()
    expect(events(owner).some(event => event.type === 'approval')).toBe(false)
    expect(events(owner)).toContainEqual({ type: 'result', result: { text: '完成' } })
    expect(run.mock.calls[0][0].execution).toBeUndefined()
    expect(run.mock.calls[0][0].scope).toBeUndefined()
    expect(await run.mock.calls[0][0].onApproval({ id: 'after-completion', kind: 'command', description: '' })).toBe(false)
  })
  it('denies a late native approval on stop and retains owning-window and concurrent-request guards', async () => {
    const owner = sender(), foreign = sender(2), decision = vi.fn()
    let requestLate!: () => void
    const run = vi.fn(async input => {
      await new Promise<void>(resolve => { requestLate = resolve })
      decision(await input.onApproval({ id: 'native-id', kind: 'command', description: '执行选中的脚本' }))
      return { text: '' }
    })
    registerNativeCanvasIpc({ run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    invoke('start', owner, payload)
    expect(() => invoke('start', owner, { ...payload, requestId: 'duplicate' })).toThrow('上一条消息')
    await vi.waitFor(() => expect(requestLate).toBeTypeOf('function'))
    expect(() => invoke('approve', foreign, { sessionId: payload.requestId, approvalId: 'native-id', approved: true })).toThrow('其他窗口')
    expect(() => invoke('cancel', foreign, { sessionId: payload.requestId })).toThrow('其他窗口')
    invoke('cancel', owner, { sessionId: payload.requestId })
    invoke('approve', owner, { sessionId: payload.requestId, approvalId: 'native-id', approved: true })
    requestLate()
    await vi.waitFor(() => expect(decision).toHaveBeenCalledWith(false))
    expect(events(owner).some(event => event.type === 'approval')).toBe(false)
  })
  it.each(['reload', 'destroyed', 'renderer crash'] as const)(
    'keeps draft work through canvas and preview navigation, then discards late output after %s',
    async end => {
      const owner = sender()
      let signal: AbortSignal | undefined
      registerNativeCanvasIpc({ projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [],
        run: async input => {
          signal = input.signal
          await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
          input.onEvent({ type: 'runtime-status', label: '上一项目的进度' })
          return { text: '上一项目的结果' }
        } })
      invoke('start', owner, { ...payload, threadId: 'drama-draft-00000000-0000-0000-0000-000000000001' })
      await vi.waitFor(() => expect(signal).toBeDefined())
      owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: owner.getURL() + '&canvasId=second' })
      owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: 'file:///app/index.html#/studio?projectId=q' })
      owner.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false, url: 'about:srcdoc' })
      expect(signal!.aborted).toBe(false)
      if (end === 'reload') {
        owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: owner.getURL() })
      } else {
        owner.emit(end === 'destroyed' ? 'destroyed' : 'render-process-gone')
      }
      expect(signal!.aborted).toBe(true)
      await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
      expect(events(owner)).not.toContainEqual({ type: 'runtime-status', label: '上一项目的进度' })
      expect(events(owner).some(event => event.type === 'result')).toBe(false)
      expect(owner.listenerCount('did-start-navigation')).toBe(0)
      expect(owner.listenerCount('render-process-gone')).toBe(0)
      expect(owner.listenerCount('destroyed')).toBe(0)
    })
  it('cancels on window navigation and validates request sizes before doing work', async () => {
    const owner = sender()
    let signal: AbortSignal | undefined
    registerNativeCanvasIpc({ projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [],
      run: async input => {
        signal = input.signal
        await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
        return { text: '' }
      } })
    invoke('start', owner, payload)
    await vi.waitFor(() => expect(signal).toBeDefined())
    owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: owner.getURL() })
    expect(signal!.aborted).toBe(true)
    expect(parseNativeCanvasRequest({ ...payload, skillIds: [] }).skillIds).toEqual([])
    expect(parseNativeCanvasRequest(payload).skillIds).toEqual(payload.skillIds)
    expect(() => parseNativeCanvasRequest({ ...payload, skillIds: ['one', 'two'] })).toThrow('Skill')
    expect(() => parseNativeCanvasRequest({ ...payload, skillIds: ['one', 'one'] })).toThrow('Skill')
    expect(() => parseNativeCanvasRequest({ ...payload, skillIds: [''] })).toThrow('Skill')
    expect(() => parseNativeCanvasRequest({ ...payload, message: 'a'.repeat(256001) })).toThrow('message')
  })
  it.each(['finish', 'project change', 'reload'] as const)('keeps a WorkBuddy reply on its original canvas until %s', async end => {
    const owner = sender()
    let finish!: () => void
    const run = vi.fn(async (_input: NativeCanvasTurnInput) => {
      await new Promise<void>(resolve => { finish = resolve })
      return { text: '原画布回执' }
    })
    registerNativeCanvasIpc({ runWorkBuddy: run, projectRoot: () => 'C:/project', models: async () => status, resolveSkills: () => [] })
    invoke('start', owner, { ...payload, agent: 'workbuddy' })
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const [input] = run.mock.calls[0]
    owner.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false, url: 'about:srcdoc' })
    owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: owner.getURL() + '&scene=second' })
    expect(input.signal.aborted).toBe(false)
    expect(input).toMatchObject({ canvasId: payload.canvasId, projectId: payload.projectId, threadId: payload.threadId })
    if (end !== 'finish') {
      owner.emit('did-start-navigation', { isMainFrame: true, isSameDocument: end === 'project change',
        url: end === 'project change' ? 'file:///app/index.html#/studio?projectId=q' : owner.getURL() })
      expect(input.signal.aborted).toBe(end === 'reload')
    }
    finish()
    await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false))
    expect(events(owner).filter(event => event.type === 'result')).toEqual(end !== 'reload' ? [{ type: 'result', result: { text: '原画布回执' } }] : [])
    expect(owner.listenerCount('did-start-navigation')).toBe(0)
  })
})
