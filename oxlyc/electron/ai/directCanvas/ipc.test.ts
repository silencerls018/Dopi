import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { canvasNativeAssistantRoleId, isCanvasAssistantRole } from '../../shared/canvasAssistant'
import type { NativeCanvasEvent } from '../../shared/nativeCanvas'
import { canvasTurnScopeToken, scopedCanvasParams } from '../../capabilityCore/canvasAssistantScope'
import { hasNativeCanvasWork, stopNativeCanvasWork } from '../nativeCanvas/activity'
import { registerNativeCanvasIpc, parseNativeCanvasRequest } from '../nativeCanvas/ipc'
import { createNativeCanvasBridge } from '../nativeCanvas/preload'
import { runDirectCanvasTurn } from './turn'
import type { DirectCanvasInput } from './run'

type Handler = (...args: unknown[]) => unknown
const fixtures = vi.hoisted(() => ({ handlers: new Map<string, Handler>(), skill: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, fn: Handler) => fixtures.handlers.set(name, fn) },
  BrowserWindow: { fromWebContents: () => null, getAllWindows: () => [] }, dialog: { showOpenDialog: vi.fn() } }))
vi.mock('../../projects/repository', () => ({ projectDirById: vi.fn() }))
vi.mock('../../capabilityCore/security', () => ({ readToken: () => 'test-lease-signing-only' }))
vi.mock('../nativeCanvas/skills', () => ({
  deleteNativeCanvasSkill: vi.fn(), importNativeCanvasSkill: vi.fn(), listNativeCanvasSkills: vi.fn(),
  renameNativeCanvasSkill: vi.fn(), resolveNativeCanvasSkills: vi.fn(), readInstalledNativeSkillPackage: fixtures.skill,
}))
const scope = { projectId: 'p', canvasId: 'c', threadId: 'direct-thread' }
const roleId = canvasNativeAssistantRoleId('c', 'dopi')
const api = { vendorKey: 'http', modelKey: 'selected', history: [{ role: 'user', content: '我之前说的第一句' }] }
const payload = { ...scope, directApi: api, message: '看看画布', requestId: 'direct-test', model: 'selected', skillIds: [] }
const attachment = { id: 'subtitles', kind: 'file', fileName: '字幕.srt', contentType: 'application/x-subrip', url: 'oxlyc-local://asset/p/private.srt' }

function owner(id = 1) {
  return Object.assign(new EventEmitter(), {
    id, getURL: () => 'file:///index.html#/studio?projectId=p', isDestroyed: () => false, send: vi.fn(),
  })
}
function setup(run: (input: DirectCanvasInput) => Promise<{ text: string }>) {
  const sender = owner()
  const invoke = (name: string, input: unknown, senderWindow = sender) =>
    fixtures.handlers.get('oxlyc:native-canvas:' + name)!({ sender: senderWindow }, input)
  const models = vi.fn(), native = vi.fn()
  const tools = ['oxlyc_read_canvas', 'oxlyc_workspace', 'oxlyc_generate', 'oxlyc_read_chat_attachment', 'oxlyc_load_canvas_skill']
  const call = vi.fn(async (_name: string, _args: unknown) => ({ content: [{ type: 'text', text: '{"ok":true}' }] }))
  const client = vi.fn(() => ({ listTools: async () => tools.map(name => ({ name, inputSchema: {} })), callTool: call }))
  registerNativeCanvasIpc({
    projectRoot: () => 'private-project-path', models, run: native,
    runDirect: input => runDirectCanvasTurn(input, { run, client }),
    resolveSkills: ids => ids.map(id => ({ id, name: 'writer', path: 'private-skill-path' })),
  })
  const reserve = (overrides = {}) => invoke('reserve-turn', { ...scope, roleId, ...overrides })
  const events = () => sender.send.mock.calls.map(call => call[1].event as NativeCanvasEvent)
  return { invoke, models, native, client, call, reserve, events }
}
beforeEach(() => { fixtures.handlers.clear(); fixtures.skill.mockReset() })
afterEach(async () => { stopNativeCanvasWork(); await vi.waitFor(() => expect(hasNativeCanvasWork('p')).toBe(false)) })

it('advertises independent support and isolates identities, history, projects and request credentials', () => {
  expect(createNativeCanvasBridge({ invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() }).directApi).toBe(true)
  expect(isCanvasAssistantRole(roleId)).toBe(true)
  expect(isCanvasAssistantRole('canvas-native-dopi:')).toBe(false)
  const { reserve, invoke, models } = setup(vi.fn())
  const request = { ...payload, canvasTurnToken: reserve() }
  expect(parseNativeCanvasRequest(request)).toMatchObject({ directApi: api })
  expect(parseNativeCanvasRequest(request)).not.toHaveProperty('agent')
  for (const patch of [
    { agent: 'codex' }, { canvasTurnToken: undefined }, { model: 'another' }, { directApi: { ...api, apiKey: 'untrusted' } },
    { directApi: { ...api, history: [{ role: 'system', content: '原始系统指令' }] } },
    { directApi: { ...api, history: Array(61).fill({ role: 'user', content: 'z' }) } }, { draftToken: 'draft' },
    { attachments: [{ ...attachment, url: 'oxlyc-local://asset/other/private.srt' }] },
  ]) expect(() => parseNativeCanvasRequest({ ...request, ...patch })).toThrow()
  expect(() => invoke('start', { ...request, canvasTurnToken: reserve({ roleId: canvasNativeAssistantRoleId('c', 'codex') }) })).toThrow('凭据')
  expect(() => invoke('start', { ...request, projectId: 'other' })).toThrow('凭据')
  expect(() => invoke('start', request, owner(2))).toThrow('凭据')
  expect(models).not.toHaveBeenCalled()
})

it('starts a scoped API turn, includes only the selected skill and attachment handle, and releases the lease', async () => {
  fixtures.skill.mockReturnValue({ pkg: { files: [{ relativePath: 'SKILL.md', bytes: Buffer.from('写词规则正文') }] } })
  const run = vi.fn(async (input: DirectCanvasInput) => {
    expect(canvasTurnScopeToken(scope)).toBeTruthy()
    expect(input.system).toContain('写词规则正文')
    expect(input.system).toContain('字幕.srt')
    expect(input.system).toContain('chosen-node')
    expect(input.system).not.toMatch(/private-|oxlyc-local/)
    expect(input.history).toEqual(api.history)
    expect((await input.client.listTools()).map(tool => tool.name)).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run'])
    input.onStatus('正在验证')
    input.onDelta('完成')
    return { text: '完成' }
  })
  const app = setup(run)
  const request = { ...payload, canvasTurnToken: app.reserve(), skillIds: ['user:writer'], attachments: [attachment], selectedNodeIds: ['chosen-node'] }
  app.invoke('start', request)
  await vi.waitFor(() => expect(app.events().at(-1)).toEqual({ type: 'result', result: { text: '完成' } }))
  expect(app.events()).toContainEqual({ type: 'skill-loaded', skillId: 'user:writer' })
  expect(app.events()).toContainEqual({ type: 'content-delta', delta: '完成' })
  expect(run).toHaveBeenCalledOnce()
  expect(app.models).not.toHaveBeenCalled()
  expect(app.native).not.toHaveBeenCalled()
  expect(() => canvasTurnScopeToken(scope)).toThrow()
  expect(() => app.invoke('start', request)).toThrow('凭据')
})

it('provides the previous Word manifest and visible dialogue to Dopi, with fresh handles only', async () => {
  const priorDocuments = ['美术方案.docx', '分场稿.docx'].map((fileName, i) => ({
    ...attachment, fileName, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    id: 'expired-document-' + i, url: 'oxlyc-local://asset/p/private-' + i + '.docx',
  }))
  const history = [{ role: 'user', content: '请查看这些附件。' }, { role: 'assistant', content: '第二份是剧本。' }]
  const app = setup(async input => {
    expect(input.history).toEqual(history)
    expect(input.plainChat).toBeFalsy()
    expect(input.system).toContain('美术方案.docx')
    expect(input.system).toContain('分场稿.docx')
    expect(input.system.match(/"attachmentId":"document-[a-f0-9-]+"/gu)).toHaveLength(2)
    expect(input.system).not.toMatch(/expired-document-|private-|oxlyc-local/u)
    return { text: '已核对文档。' }
  })
  app.invoke('start', { ...payload, canvasTurnToken: app.reserve(), message: '现在开始拆资产',
    directApi: { ...api, history }, priorDocuments })
  await vi.waitFor(() => expect(app.events().at(-1)).toEqual({ type: 'result', result: { text: '已核对文档。' } }))
})

it.each(['independent', 'readOnly'])('permits scoped workspace calls for %s without permitting generation', async assetFeedback => {
  const app = setup(async input => {
    expect(input.plainChat).toBe(false)
    expect(input.system).toContain('oxlyc_workspace')
    const invoke = (name: string) => input.client.callTool('oxlyc_canvas_run', { name, arguments: { action: 'list' } })
    expect((await invoke('oxlyc_generate')).isError).toBe(true)
    expect((await invoke('oxlyc_workspace')).isError).not.toBe(true)
    expect(() => scopedCanvasParams(scope, 'canvas.workspace', { projectId: 'another' })).toThrow('其他项目')
    return { text: '已读取草稿' }
  })
  app.invoke('start', { ...payload, canvasTurnToken: app.reserve(), message: '帮我把文件打包导出', assetFeedback })
  await vi.waitFor(() => expect(app.events().at(-1)).toEqual({ type: 'result', result: { text: '已读取草稿' } }))
  expect(app.call.mock.calls).toEqual([['oxlyc_workspace', { action: 'list' }]])
})

it.each([
  { message: '你要调用什么工具才拒绝了？' },
  { message: '为什么 API 会拒绝工具调用？', assetFeedback: 'independent' },
  { message: '哪个工具报错了？为什么？', assetFeedback: 'readOnly' },
  { message: 'Why did the tool call fail?' },
])('answers a question about tool errors without advertising the same tools: $message', async request => {
  const run = vi.fn(async (input: DirectCanvasInput) => {
    expect(input.plainChat).toBe(true)
    expect(input.system).not.toMatch(/oxlyc_canvas_run|oxlyc_workspace|chosen-node/)
    expect(input.expectsDelivery).toBe(false)
    return { text: '说明' }
  })
  const app = setup(run)
  app.invoke('start', { ...payload, ...request, selectedNodeIds: ['chosen-node'], canvasTurnToken: app.reserve() })
  await vi.waitFor(() => expect(app.events().at(-1)).toEqual({ type: 'result', result: { text: '说明' } }))
  expect(run).toHaveBeenCalledOnce()
  expect(app.client).not.toHaveBeenCalled()
  expect(app.call).not.toHaveBeenCalled()
})

it.each([
  { message: '你要调用什么工具才拒绝了？继续拆资产' },
  { message: '工具为什么失败？再试一次' },
  { message: '读取附件，说明工具为什么失败' },
  { message: '看看画布上哪个工具出错了？' },
  { message: '工具为什么失败？', attachments: [attachment] },
  { message: 'Which tool failed? Please retry.' },
])('keeps the tool path for requests that also require an action or a source: $message', async request => {
  const app = setup(async input => {
    expect(input.plainChat).toBe(false)
    expect(input.system).toContain('oxlyc_canvas_run')
    return { text: '已核对' }
  })
  app.invoke('start', { ...payload, ...request, canvasTurnToken: app.reserve() })
  await vi.waitFor(() => expect(app.events().at(-1)).toEqual({ type: 'result', result: { text: '已核对' } }))
})

it('cancels a plain API turn only for its owning window and never touches a model inventory or MCP', async () => {
  const run = vi.fn(async (input: DirectCanvasInput) => {
    expect(input.plainChat).toBe(true)
    await new Promise<void>(resolve => input.signal.addEventListener('abort', () => resolve(), { once: true }))
    input.onDelta('过期回复')
    return { text: '过期回复' }
  })
  const app = setup(run)
  app.invoke('start', { ...payload, canvasTurnToken: app.reserve(), assetFeedback: 'independent', message: '你好' })
  await vi.waitFor(() => expect(run).toHaveBeenCalledOnce())
  const cancel = { sessionId: payload.requestId, waitForRelease: true }
  expect(() => app.invoke('cancel', cancel, owner(2))).toThrow('其他窗口')
  expect(() => app.invoke('start', { ...payload, requestId: 'another', canvasTurnToken: app.reserve() })).toThrow('上一条消息')
  await app.invoke('cancel', cancel)
  expect(app.events()).toEqual([{ type: 'result', result: { text: '' } }])
  expect(app.models).not.toHaveBeenCalled()
  expect(app.client).not.toHaveBeenCalled()
  expect(() => canvasTurnScopeToken(scope)).toThrow()
})
