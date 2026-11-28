import { describe, expect, it, vi } from 'vitest'
import { startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { ensureToken } from './security'
import { canvasScopeToken, canvasTurnScopeToken, beginCanvasAssistantTurn } from './canvasAssistantScope'
import { CANVAS_CREATIVE_SKILLS, CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { createCanvasMcpClient } from '../ai/nativeCanvas/mcpClient'
import { botDramaToken, DRAMA_BOT_MCP_PATH } from './dramaProjectBridge'
import { DRAMA_ANALYSIS_TOOL } from '../shared/dramaAnalysisTool'
import { NATIVE_CANVAS_AGENTS } from '../shared/nativeCanvas'
import { readMcpPort } from './lockfile'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { oxlycMcpServerName } from './hermesMcpRegistration'
import { prepareHermesNetworkEnvironment } from '../ai/hermes/runtimeNetwork'

// Phase 4 工具桥 · MCP over HTTP：Hermes 经 127.0.0.1/mcp 连 oxlyc 画布工具。
// 验证协议握手（initialize）、工具列表、以及 Bearer 鉴权。
// GUI 不在线 → invoke 走进程内 dispatch（Hermes 网关：免费画布操作直放行、付费走 env 逃生口）。

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'documents' ? '/tmp/doc' : '/tmp/ud'),
    getAppPath: () => process.cwd(),
  },
  session: { defaultSession: {} },
}))

vi.mock('../systemProxy', () => ({
  applySystemProxy: vi.fn(async () => {}),
}))

vi.mock('./lockfile', () => ({
  readLiveInstance: () => null, // 无 GUI → 进程内 dispatch
  writeMcpPort: () => undefined,
  readMcpPort: vi.fn(() => null),
}))

// dispatch 需要磁盘网关（写真实 project.json）。测试用临时目录 + 注入 env。
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { zipSync } from 'fflate'

let server: McpHttpServerHandle | null = null

it('shares one project analysis between a native turn and the project BOT through their actual HTTP scopes', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-project-mcp-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
  let release: (() => void) | undefined
  try {
    const { createNamedProject } = await import('./core')
    const { projectDirById } = await import('../projects/repository')
    const project = createNamedProject('拆解会话'), root = projectDirById(project.id)!
    const f = path.join(root, '.oxlyc', 'project.json'), doc = JSON.parse(fs.readFileSync(f, 'utf8'))
    doc.payload.workbenchDocument = { contentJson: { type: 'doc', content: ['SC01 候车室 夜 内', '钟声响起。'].map(text =>
      ({ type: 'paragraph', content: [{ type: 'text', text }] })) } }
    fs.writeFileSync(f, JSON.stringify(doc))
    const token = ensureToken()
    server = await startMcpHttpServer()
    const port = server.port
    const request = (route: string, token: string, method: string, params: unknown) =>
      fetch('http://127.0.0.1:' + port + route, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const scope = { projectId: project.id, canvasId: 'first', agent: 'minimax' }
    release = beginCanvasAssistantTurn(scope)
    const native = canvasTurnScopeToken(scope), bot = botDramaToken(project.id, token)
    const call = async (route: string, token: string, args: Record<string, unknown>) =>
      (await (await request(route, token, 'tools/call', { name: DRAMA_ANALYSIS_TOOL, arguments: args })).json()).result
    const decode = (reply: { isError?: boolean; content: { text: string }[] }) => {
      expect(reply.isError, reply.content[0].text).not.toBe(true)
      return JSON.parse(reply.content[0].text)
    }
    expect((await request(DRAMA_BOT_MCP_PATH, token, 'tools/list', {})).status).toBe(401)
    expect((await request('/mcp', bot, 'tools/list', {})).status).toBe(401)
    expect((await (await request(DRAMA_BOT_MCP_PATH, bot, 'tools/list', {})).json()).result.tools.map((t: { name: string }) => t.name)).toEqual([DRAMA_ANALYSIS_TOOL])
    expect((await call(DRAMA_BOT_MCP_PATH, bot, { action: 'status', projectId: 'other' })).isError).toBe(true)
    const job = decode(await call('/mcp/canvas', native, { action: 'start', mode: 'analysis' }))
    expect(job).toMatchObject({ status: 'collecting', total: 1, completed: 0 })
    const resumed = decode(await call(DRAMA_BOT_MCP_PATH, bot, { action: 'next', taskId: job.taskId }))
    expect(resumed.nextUnit).toEqual(job.nextUnit)
    const skill = decode(await call(DRAMA_BOT_MCP_PATH, bot, { action: 'material', taskId: job.taskId, path: 'SKILL.md' }))
    expect(skill.text).toContain('drama-master-table')
    const payload = { meta: { title: '候车室' }, roles: [], rows: [], assets: { 人物资产: [], 场景资产: [], 道具资产: [['圆钟', '场次 01', '']] },
      scene_index: [{ sc: '01', scname: '候车室', props: ['圆钟'] }], source_check: { '01': [{ quote: '钟声响起。', props: ['圆钟'] }] } }
    const receipt = decode(await call(DRAMA_BOT_MCP_PATH, bot, { action: 'submit', unitId: job.nextUnit.unitId, taskId: job.taskId, payload }))
    expect(receipt).toMatchObject({ status: 'analysis', completed: 1, openAction: { projectId: project.id, taskId: job.taskId } })
    expect(receipt.libraryLink).toContain('?task=' + job.taskId)
    expect(decode(await call('/mcp/canvas', native, { action: 'status', taskId: job.taskId }))).toEqual(receipt)
    release()
    doc.payload.workbenchDocument = {}
    doc.payload.generationCanvases = [{ id: 'script-canvas', name: '1-2', snapshot: { nodes: [
      { id: 'script', kind: 'text', title: '分场剧本', prompt: 'SC02 通道\n经理走来。' },
      { id: 'other', kind: 'text', title: '备注', prompt: '补拍通道空镜。' },
    ] } }]
    fs.writeFileSync(f, JSON.stringify(doc))
    const choose = decode(await call(DRAMA_BOT_MCP_PATH, bot, { action: 'start' }))
    expect(choose.status).toBe('source_required')
    expect(choose.libraryLink).toBeUndefined()
    const selected = { action: 'start', mode: 'analysis', payload: { sourceCanvasId: 'script-canvas', sourceNodeId: 'script' } }
    const fromNode = decode(await call(DRAMA_BOT_MCP_PATH, bot, selected))
    expect(fromNode.nextUnit.text).toContain('经理走来')
    for (const agent of ['hermes', ...NATIVE_CANVAS_AGENTS]) {
      const turn = { projectId: project.id, canvasId: 'script-canvas', agent }
      release = beginCanvasAssistantTurn(turn)
      const token = agent === 'hermes' ? canvasScopeToken({ ...turn, attachmentReader: 'hermes' }) : canvasTurnScopeToken(turn)
      const advertised = (await (await request('/mcp/canvas', token, 'tools/list', {})).json()).result.tools
      expect(advertised.some((tool: { name: string }) => tool.name === DRAMA_ANALYSIS_TOOL), agent).toBe(true)
      expect(decode(await call('/mcp/canvas', token, selected)).taskId, agent).toBe(fromNode.taskId)
      release()
    }
    release = beginCanvasAssistantTurn({ ...scope, threadId: 'drama-draft-' + crypto.randomUUID() })
    const draft = canvasTurnScopeToken(scope)
    const draftTools = (await (await request('/mcp/canvas', draft, 'tools/list', {})).json()).result.tools
    expect(draftTools.some((tool: { name: string }) => tool.name === DRAMA_ANALYSIS_TOOL)).toBe(false)
    expect((await (await request('/mcp/canvas', draft, 'tools/call', { name: DRAMA_ANALYSIS_TOOL, arguments: { action: 'start' } })).json()).error).toBeTruthy()
  } finally {
    release?.(); await server?.close(); server = null
    vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('installs uploaded Skill packages over the real HTTP tool route for Hermes and native agents', async () => {
  const core = await import('./core'), repository = await import('../projects/repository')
  const skills = await import('../ai/nativeCanvas/skills')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-install-http-'))
  const previousProjects = process.env.OXLYC_PROJECTS_DIR, previousSettings = process.env.OXLYC_SETTINGS_DIR
  process.env.OXLYC_PROJECTS_DIR = path.join(tmp, 'projects'); process.env.OXLYC_SETTINGS_DIR = path.join(tmp, 'settings')
  let release: (() => void) | undefined
  try {
    const project = core.createNamedProject('Skill install HTTP'), root = repository.projectDirById(project.id)!
    const directory = path.join(root, 'assets', 'imported')
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(path.join(directory, 'writing.zip'), zipSync({ 'SKILL.md': Buffer.from('# HTTP Skill\nWrite accurately.'), 'references/example.md': Buffer.from('Example') }))
    ensureToken(); server = await startMcpHttpServer()
    for (const agent of ['hermes', 'codex', 'workbuddy']) {
      const scope = { projectId: project.id, canvasId: agent, agent }
      release = beginCanvasAssistantTurn({ ...scope, attachments: [{ id: 'upload', kind: 'file', fileName: 'writing.zip', contentType: 'application/zip', url: `oxlyc-local://asset/${project.id}/assets/imported/writing.zip` }] })
      const token = agent === 'hermes' ? canvasScopeToken({ ...scope, attachmentReader: 'hermes' }) : canvasTurnScopeToken(scope)
      const call = (attachmentId: string) => fetch(`http://127.0.0.1:${server!.port}/mcp/canvas`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_install_canvas_skill', arguments: { attachmentId } } }) }).then(response => response.json())
      const reply = await call('upload')
      expect(reply.result.isError).not.toBe(true)
      const result = JSON.parse(reply.result.content[0].text)
      expect(result).toMatchObject({ ok: true, skill: { name: 'HTTP Skill' } })
      expect(JSON.parse((await call('upload')).result.content[0].text).skill.id).toBe(result.skill.id)
      expect((await call('foreign')).result.isError).toBe(true)
      release()
      const expired = await call('upload')
      expect(expired.error || expired.result?.isError).toBeTruthy()
    }
    expect(skills.listNativeCanvasSkills()).toHaveLength(3)
  } finally {
    release?.(); await server?.close(); server = null
    if (previousProjects === undefined) delete process.env.OXLYC_PROJECTS_DIR; else process.env.OXLYC_PROJECTS_DIR = previousProjects
    if (previousSettings === undefined) delete process.env.OXLYC_SETTINGS_DIR; else process.env.OXLYC_SETTINGS_DIR = previousSettings
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('reads attached project assets through native and explicit Hermes scopes, excluding public, legacy and stale access', async () => {
  const core = await import('./core'), repository = await import('../projects/repository')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-attachment-http-')), previous = process.env.OXLYC_PROJECTS_DIR
  process.env.OXLYC_PROJECTS_DIR = tmp
  let release: (() => void) | undefined, releaseHermes: (() => void) | undefined
  try {
    const project = core.createNamedProject('Attachment HTTP fixture'), publicToken = ensureToken()
    const root = repository.projectDirById(project.id)!, directory = path.join(root, 'assets', 'imported')
    fs.mkdirSync(directory, { recursive: true }); fs.writeFileSync(path.join(directory, 'script.sql'), 'select \'原始对白\';')
    const scope = { projectId: project.id, canvasId: 'attachment-canvas', agent: 'codex' }
    release = beginCanvasAssistantTurn({ ...scope, attachments: [{ id: 'script', kind: 'file', fileName: 'script.sql', contentType: 'application/octet-stream', url: `oxlyc-local://asset/${project.id}/assets/imported/script.sql` }] })
    const token = canvasTurnScopeToken(scope), hermes = { projectId: project.id, canvasId: 'hermes' }
    releaseHermes = beginCanvasAssistantTurn(hermes)
    const hermesToken = canvasTurnScopeToken(hermes)
    server = await startMcpHttpServer()
    vi.mocked(readMcpPort).mockReturnValue(server.port)
    const nativeClient = createCanvasMcpClient(scope, new AbortController().signal)
    expect((await nativeClient.listTools()).map(tool => tool.name)).toContain(CANVAS_CHAT_ATTACHMENT_TOOL)
    const call = async (method: string, params: Record<string, unknown> = {}, auth = token) => fetch(`http://127.0.0.1:${server!.port}/mcp/canvas`, {
      method: 'POST', headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }).then(response => response.json())
    expect((await call('tools/list')).result.tools.map((tool: { name: string }) => tool.name)).toContain(CANVAS_CHAT_ATTACHMENT_TOOL)
    expect((await call('tools/list', {}, hermesToken)).result.tools.map((tool: { name: string }) => tool.name)).not.toContain(CANVAS_CHAT_ATTACHMENT_TOOL)
    const longLivedToken = canvasScopeToken({ projectId: scope.projectId, canvasId: scope.canvasId })
    expect((await call('tools/list', {}, longLivedToken)).result.tools.map((tool: { name: string }) => tool.name)).not.toContain(CANVAS_CHAT_ATTACHMENT_TOOL)
    expect((await call('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: 'script' } }, longLivedToken)).error).toBeTruthy()
    const publicTools = await mcpCall('tools/list', {}, publicToken)
    expect((publicTools.body.result as { tools: Array<{ name: string }> }).tools.map(tool => tool.name)).not.toContain(CANVAS_CHAT_ATTACHMENT_TOOL)
    const read = await nativeClient.callTool(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: 'script' })
    expect(read.isError).not.toBe(true)
    expect(JSON.parse(read.content![0].text!)).toMatchObject({ text: 'select \'原始对白\';', complete: true })
    const wrong = await call('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: 'script', projectId: 'other' } })
    expect(wrong.result.isError).toBe(true)
    const skill = await nativeClient.callTool(CANVAS_CREATIVE_SKILL_TOOL, { name: 'scene-reference' })
    expect(skill.isError).not.toBe(true)
    expect(JSON.parse(skill.content![0].text!).name).toBe('scene-reference')
    const wrongSkill = await call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: 'scene-reference', projectId: 'other' } })
    expect(wrongSkill.result.isError).toBe(true)
    release()
    release = beginCanvasAssistantTurn(scope)
    const stale = await call('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: 'script' } })
    expect(stale.error || stale.result?.isError).toBeTruthy()
    releaseHermes()
    const scopedHermesToken = canvasScopeToken({ ...hermes, attachmentReader: 'hermes' })
    // Stable discovery works before the next Hermes turn starts.
    expect((await call('tools/list', {}, scopedHermesToken)).result.tools.map((tool: { name: string }) => tool.name)).toContain(CANVAS_CHAT_ATTACHMENT_TOOL)
    const { prepareHermesCanvasAttachments } = await import('../ai/hermes/canvasAttachments')
    const attached = prepareHermesCanvasAttachments([{ id: 'upload', kind: 'file', fileName: 'script.sql', contentType: 'application/sql',
      url: `oxlyc-local://asset/${project.id}/assets/imported/script.sql` }], project.id, hermes.canvasId)
    releaseHermes = beginCanvasAssistantTurn({ ...hermes, agent: 'hermes', attachments: attached })
    const hermesRead = await call('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: attached[0].id } }, scopedHermesToken)
    expect(hermesRead.result.isError).not.toBe(true)
    expect(JSON.parse(hermesRead.result.content[0].text).text).toBe('select \'原始对白\';')
    releaseHermes()
    releaseHermes = beginCanvasAssistantTurn({ ...hermes, agent: 'hermes', attachments: prepareHermesCanvasAttachments(attached, project.id, hermes.canvasId) })
    expect((await call('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: attached[0].id } }, scopedHermesToken)).result.isError).toBe(true)
  } finally {
    release?.(); releaseHermes?.(); await server?.close(); server = null
    vi.mocked(readMcpPort).mockReturnValue(null)
    if (previous === undefined) delete process.env.OXLYC_PROJECTS_DIR; else process.env.OXLYC_PROJECTS_DIR = previous
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}, 10000)

it('serves discovery and reads while a generation is waiting, without crossing response collectors', async () => {
  const runtime = await import('../runtime')
  const core = await import('./core')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-concurrent-mcp-'))
  const previous = process.env.OXLYC_PROJECTS_DIR, spend = process.env.OXLYC_LOOP_SPEND_OK
  process.env.OXLYC_PROJECTS_DIR = tmp; process.env.OXLYC_LOOP_SPEND_OK = '1'
  let finish!: (value: never) => void, submitted!: () => void
  const started = new Promise<void>(resolve => { submitted = resolve })
  const run = vi.spyOn(runtime, 'runTask').mockImplementation(async () => { submitted(); return new Promise(resolve => { finish = resolve }) })
  let generation: Promise<unknown> | undefined
  let release: (() => void) | undefined
  try {
    const project = core.createNamedProject('Concurrent MCP fixture'), token = ensureToken()
    const scope = { projectId: project.id, canvasId: 'legacy' }
    release = beginCanvasAssistantTurn(scope)
    server = await startMcpHttpServer()
    generation = fetch(`http://127.0.0.1:${server.port}/mcp/canvas`, { method: 'POST', headers: { authorization: `Bearer ${canvasTurnScopeToken(scope)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_generate', arguments: { projectId: project.id, vendor: 'fixture', modelKey: 'fixture', intent: 'image', prompt: 'fixture' } } }) })
      .then(async response => ({ status: response.status, body: await response.json() }))
    await Promise.race([started, generation.then(reply => { throw new Error(`Generation did not reach the vendor: ${JSON.stringify(reply)}`) })])
    const discovery = await fetch(`http://127.0.0.1:${server.port}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 22, method: 'tools/list' }), signal: AbortSignal.timeout(1500) }).then(response => response.json())
    expect(discovery.id).toBe(22)
    expect(discovery.result.tools.some((tool: { name: string }) => tool.name === 'oxlyc_ask_user')).toBe(true)
    const read = await mcpCall('tools/call', { name: 'oxlyc_read_canvas', arguments: { projectId: project.id } }, token)
    expect(read.body.result).toHaveProperty('content')
    finish({ id: 'one-task', status: 'succeeded', assets: [{ type: 'image', url: 'https://fixture/result.png' }] } as never)
    const result = await generation as Awaited<ReturnType<typeof mcpCall>>
    expect(result.body.id).toBe(1)
    expect((result.body.result as { isError?: boolean }).isError).not.toBe(true)
    expect(run).toHaveBeenCalledOnce()
  } finally {
    finish?.({ status: 'failed', assets: [], error: 'fixture cleanup' } as never)
    await generation?.catch(() => {})
    release?.(); run.mockRestore(); await server?.close(); server = null
    if (previous === undefined) delete process.env.OXLYC_PROJECTS_DIR; else process.env.OXLYC_PROJECTS_DIR = previous
    if (spend === undefined) delete process.env.OXLYC_LOOP_SPEND_OK; else process.env.OXLYC_LOOP_SPEND_OK = spend
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}, 10000)

async function mcpCall(method: string, params?: Record<string, unknown>, auth?: string) {
  const res = await fetch(`http://127.0.0.1:${server!.port}/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(auth ? { authorization: `Bearer ${auth}` } : {}),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

describe('capabilityCore/mcpHttpServer', () => {
  it.each(CANVAS_CREATIVE_SKILLS)('loads bundled $name only through an active scoped canvas turn, with a real activity receipt', async (skill) => {
    const publicToken = ensureToken(), scope = { projectId: 'skill-http-project', canvasId: 'skill-http-canvas' }
    const activity = vi.fn(), release = beginCanvasAssistantTurn(scope, activity)
    const token = canvasTurnScopeToken(scope)
    let nextRelease: (() => void) | undefined
    server = await startMcpHttpServer()
    const call = async (argumentsValue: Record<string, unknown>, auth = token) => {
      const response = await fetch(`http://127.0.0.1:${server!.port}/mcp/canvas`, { method: 'POST', headers: { Authorization: `Bearer ${auth}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: argumentsValue } }) })
      return { status: response.status, body: await response.json() }
    }
    try {
      const publicTools = await mcpCall('tools/list', {}, publicToken)
      expect((publicTools.body.result as { tools: Array<{ name: string }> }).tools.map(tool => tool.name)).not.toContain(CANVAS_CREATIVE_SKILL_TOOL)
      expect((await mcpCall('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: 'scene-reference' } }, publicToken)).body.error).toBeTruthy()
      expect((await call({ name: 'scene-reference' }, publicToken)).status).toBe(401)
      const response = await call({ name: skill.name })
      const content = JSON.parse(response.body.result.content[0].text)
      const bytes = fs.readFileSync(path.join(process.cwd(), 'resources', 'canvas-creative-skills', skill.name, 'SKILL.md'))
      expect(content).toEqual({ name: skill.name, title: skill.title, content: bytes.toString('utf8'), version: crypto.createHash('sha256').update(bytes).digest('hex') })
      expect(activity.mock.calls.map(([event]) => event.status)).toEqual(['running', 'done'])
      expect(activity.mock.calls[1][0]).toMatchObject({ toolName: CANVAS_CREATIVE_SKILL_TOOL, label: `读取专业技能：${skill.title}` })
      expect(activity.mock.calls[1][0].references).toBeUndefined()
      expect((await call({ name: '../private' })).body.result.isError).toBe(true)
      expect((await call({ name: 'scene-reference', projectId: 'other' })).body.result.isError).toBe(true)
      expect(activity).toHaveBeenCalledTimes(2)
      release()
      expect((await call({ name: 'scene-reference' })).body.result.isError).toBe(true)
      nextRelease = beginCanvasAssistantTurn(scope, activity)
      expect((await call({ name: 'scene-reference' })).body.result.isError).toBe(true)
      expect(activity).toHaveBeenCalledTimes(2)
    } finally { release(); nextRelease?.(); await server.close(); server = null }
  })
  it('authenticates the dedicated canvas endpoint and rejects scope escalation and stopped turns', async () => {
    ensureToken()
    const scope = { projectId: 'isolated-project', canvasId: 'one' }, token = canvasScopeToken(scope)
    const release = beginCanvasAssistantTurn(scope)
    server = await startMcpHttpServer()
    const call = async (endpoint: string, method: string, params = {}) => {
      const response = await fetch(`http://127.0.0.1:${server!.port}${endpoint}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
      return { status: response.status, body: await response.json() }
    }
    try {
      expect((await call('/mcp', 'tools/list')).status).toBe(401)
      const discovery = await call('/mcp/canvas', 'tools/list')
      expect(discovery.status).toBe(200)
      expect(discovery.body.result.tools.some((tool: { name: string }) => tool.name === 'oxlyc_edit_canvas')).toBe(true)
      expect((await call('/mcp/canvas', 'tools/call', { name: 'oxlyc_create_project', arguments: {} })).body.error).toBeTruthy()
      const wrongProject = await call('/mcp/canvas', 'tools/call', { name: 'oxlyc_read_canvas', arguments: { projectId: 'other' } })
      expect(wrongProject.body.result.isError).toBe(true)
      release()
      const stopped = await call('/mcp/canvas', 'tools/call', { name: 'oxlyc_read_canvas', arguments: { projectId: scope.projectId } })
      expect(stopped.body.result.isError).toBe(true)
    } finally { release(); await server.close(); server = null }
  })
  it.skipIf(!process.env.OXLYC_TEST_MCP_PYTHON)('real native Hermes BOT profiles discover and read their signed project analysis', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-drama-hermes-'))
    vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
    vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
    try {
      const { createNamedProject } = await import('./core')
      const { projectDirById } = await import('../projects/repository')
      const { ensureBotDramaServer, projectBotProfileHome } = await import('../bots/projectBotHome')
      const project = createNamedProject('BOT 原生发现'), dir = projectDirById(project.id)!
      const file = path.join(dir, '.oxlyc', 'project.json'), document = JSON.parse(fs.readFileSync(file, 'utf8'))
      document.payload.workbenchDocument = { contentJson: { type: 'doc', content: ['SC01 内 夜', '红伞撑开。', 'SC02 外 日', '旧伞收起。']
        .map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) } }
      fs.writeFileSync(file, JSON.stringify(document))
      const scope = { id: project.id, dir, storage: dir }
      server = await startMcpHttpServer()
      const homes = ['production-designer', 'film-director', 'custom-profile'].map(profile => {
        const home = projectBotProfileHome(scope, profile)
        fs.mkdirSync(home, { recursive: true })
        fs.writeFileSync(path.join(home, 'config.yaml'), 'model: test\n')
        ensureBotDramaServer(scope, profile, server!.port, ensureToken())
        return home
      })
      const python = process.env.OXLYC_TEST_MCP_PYTHON!
      const { stdout } = await promisify(execFile)(python, [path.resolve('scripts/check-hermes-mcp-multiplex.py'), ...homes], {
        windowsHide: true, timeout: 60_000, env: { ...await prepareHermesNetworkEnvironment(python, process.env),
          HERMES_HOME: tmp, PYTHONIOENCODING: 'utf-8', TEST_MCP_DRAMA: '1' },
      })
      expect(stdout).toContain('PASS: production-designer scoped breakdown with original Skill')
      expect(stdout.match(/PASS: .* native BOT project analysis/g)).toHaveLength(homes.length)
    } finally {
      await server?.close(); server = null
      vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true })
    }
  }, 70_000)
  it.skipIf(!process.env.OXLYC_TEST_MCP_PYTHON)('real Hermes exposes canvas tools to every multiplexed profile', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-mcp-multiplex-'))
    const previousProjectsDir = process.env.OXLYC_PROJECTS_DIR
    process.env.OXLYC_PROJECTS_DIR = path.join(tmp, 'projects')
    server = await startMcpHttpServer()
    try {
      const networkEnv = await prepareHermesNetworkEnvironment(process.env.OXLYC_TEST_MCP_PYTHON!, process.env)
      const profiles = ['cinematographer', 'film-director', 'production-designer', 'storyboard-artist', 'gaffer', 'screenwriter', 'oxlyc']
      const makeHomes = (legacy: boolean) => profiles.map((profile) => {
        const home = path.join(tmp, `${legacy ? 'legacy-' : ''}${profile}`)
        fs.mkdirSync(home)
        const name = legacy ? 'oxlyc' : oxlycMcpServerName(profile)
        fs.writeFileSync(path.join(home, 'config.yaml'), JSON.stringify({
          platform_toolsets: { api_server: [name] },
          mcp_servers: { [name]: {
            url: `http://127.0.0.1:${server!.port}/mcp`,
            headers: { Authorization: `Bearer ${ensureToken()}` },
            enabled: true, connect_timeout: 8, timeout: 10,
          } },
        }))
        return home
      })
      const check = (homes: string[], edit = false) => promisify(execFile)(process.env.OXLYC_TEST_MCP_PYTHON!, [
        path.resolve('scripts/check-hermes-mcp-multiplex.py'), ...homes,
      ], { windowsHide: true, timeout: 45000, env: { ...networkEnv, HERMES_HOME: tmp, PYTHONIOENCODING: 'utf-8', TEST_MCP_EDIT: edit ? '1' : '' } })
      // Reproduce the original failure before proving the isolated registration fixes it.
      await expect(check(makeHomes(true))).rejects.toThrow('legacy-film-director: missing oxlyc_read_canvas')
      const result = await check(makeHomes(false), true)
      expect(result.stdout.match(/PASS: .* real Hermes canvas catalog/g)).toHaveLength(profiles.length)
      expect(result.stdout.match(/PASS: .* real Hermes canvas edit/g)).toHaveLength(profiles.length)
    } finally {
      await server.close()
      server = null
      if (previousProjectsDir === undefined) delete process.env.OXLYC_PROJECTS_DIR
      else process.env.OXLYC_PROJECTS_DIR = previousProjectsDir
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }, 50000)
  it.skipIf(!process.env.OXLYC_TEST_MCP_PYTHON)('real MCP SDK initializes and discovers canvas edit tools', async () => {
    const token = ensureToken()
    server = await startMcpHttpServer()
    try {
      const script = [
        'import asyncio, os, httpx2',
        'from mcp import ClientSession',
        'from mcp.client.streamable_http import streamable_http_client',
        'async def main():',
        ' async with httpx2.AsyncClient(headers={"Authorization":"Bearer "+os.environ["TEST_MCP_TOKEN"]}) as client:',
        '  async with streamable_http_client(os.environ["TEST_MCP_URL"],http_client=client) as streams:',
        '   async with ClientSession(streams[0],streams[1],read_timeout_seconds=10) as session:',
        '    await session.initialize()',
        '    result=await session.list_tools()',
        '    names=[t.name for t in result.tools]',
        '    assert "oxlyc_read_canvas" in names and "oxlyc_set_node_prompt" in names',
        '    print("PASS: actual SDK canvas tool discovery")',
        'asyncio.run(main())',
      ].join('\n')
      const result = await promisify(execFile)(process.env.OXLYC_TEST_MCP_PYTHON!, ['-c', script], {
        windowsHide: true, timeout: 20000,
        env: { ...await prepareHermesNetworkEnvironment(process.env.OXLYC_TEST_MCP_PYTHON!, process.env), TEST_MCP_TOKEN: token, TEST_MCP_URL: `http://127.0.0.1:${server.port}/mcp` },
      })
      expect(result.stdout).toContain('PASS: actual SDK')
    } finally {
      await server.close()
      server = null
    }
  }, 25000)
  it('无 token → 401；对 token → initialize 握手 + tools/list', async () => {
    const token = ensureToken()
    server = await startMcpHttpServer()
    try {
      const noAuth = await mcpCall('initialize', { protocolVersion: '2025-11-25' }, '')
      expect(noAuth.status).toBe(401)

      const init = await mcpCall('initialize', { protocolVersion: '2025-11-25' }, token)
      expect(init.status).toBe(200)
      expect((init.body.result as { serverInfo?: { name?: string } }).serverInfo?.name).toBe('oxlyc-capability-core')
      expect((init.body.result as { capabilities?: { tools?: unknown } }).capabilities?.tools).toBeTruthy()
      const initialized = await fetch(`http://127.0.0.1:${server.port}/mcp`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
        signal: AbortSignal.timeout(3000),
      })
      expect(initialized.status).toBe(202)
      expect(await initialized.text()).toBe('')

      const tools = await mcpCall('tools/list', {}, token)
      const names = ((tools.body.result as { tools?: Array<{ name: string }> }).tools || []).map((t) => t.name)
      expect(names).toContain('oxlyc_create_image_node')
      expect(names).toContain('oxlyc_create_video_node')
      expect(names).toContain('oxlyc_add_nodes')
      expect(names).toContain('oxlyc_generate')
    } finally {
      if (server) await server.close()
      server = null
    }
  })

  it('tools/call 建图片草稿节点 → canvas.addNodes（免费可撤，不走生成/不扣费）', async () => {
    // 用临时 HOME 隔离项目仓库
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-mcp-http-'))
    const userData = path.join(tmp, 'userData')
    const documents = path.join(tmp, 'documents')
    fs.mkdirSync(userData, { recursive: true })
    fs.mkdirSync(documents, { recursive: true })
    process.env.OXLYC_ELECTRON_USER_DATA_DIR = userData
    process.env.OXLYC_PROJECTS_DIR = documents
    try {
      const token = ensureToken()
      server = await startMcpHttpServer()
      // 建项目（经 MCP 工具 oxlyc_create_project）
      const created = await mcpCall(
        'tools/call',
        { name: 'oxlyc_create_project', arguments: { name: 'MCP HTTP 项目' } },
        token,
      )
      const createContent = (created.body.result as { content?: Array<{ text?: string }> }).content || []
      const projectId = (JSON.parse(createContent[0]?.text || '{}') as { id?: string }).id || ''
      expect(projectId).toBeTruthy()
      // 铺图片草稿节点
      const call = await mcpCall(
        'tools/call',
        {
          name: 'oxlyc_create_image_node',
          arguments: { projectId, prompt: '海边夕阳', title: '镜头 1', aspectRatio: '16:9', width: 1280, height: 720 },
        },
        token,
      )
      expect(call.status).toBe(200)
      const content = (call.body.result as { content?: Array<{ text?: string }> }).content || []
      const parsed = JSON.parse(content[0]?.text || '{}')
      expect(parsed.ids).toHaveLength(1)
      // 读画布验证节点落盘（经 MCP 工具 oxlyc_read_canvas）
      const read = await mcpCall('tools/call', { name: 'oxlyc_read_canvas', arguments: { projectId } }, token)
      const readContent = (read.body.result as { content?: Array<{ text?: string }> }).content || []
      const readParsed = JSON.parse(readContent[0]?.text || '{}') as { nodes?: unknown[] }
      expect(readParsed.nodes).toHaveLength(1)
      expect(readParsed).not.toHaveProperty('promptsLoaded')
      const scope = { projectId, canvasId: 'legacy' }, activity = vi.fn(), release = beginCanvasAssistantTurn(scope, activity)
      try {
        const response = await fetch(`http://127.0.0.1:${server.port}/mcp/canvas`, { method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${canvasScopeToken(scope)}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'oxlyc_read_canvas', arguments: {} } }) })
        const native = await response.json() as { result: { content: { text: string }[] } }
        expect(JSON.parse(native.result.content[0].text)).toMatchObject({ nodes: readParsed.nodes, promptsLoaded: false })
        expect(activity.mock.calls.map(([event]) => event.status)).toEqual(['running', 'done'])
        expect(activity.mock.calls[1][0].references).toBeUndefined()
        activity.mockClear()
        const createdResponse = await fetch(`http://127.0.0.1:${server.port}/mcp/canvas`, { method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${canvasScopeToken(scope)}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'oxlyc_add_nodes', arguments: { nodes: [{ kind: 'text', title: '物料清单.md', prompt: '仅创建文本，不调用模型' }] } } }) })
        const createdBody = await createdResponse.json() as { result: { content: { text: string }[] } }
        const receipt = JSON.parse(createdBody.result.content[0].text) as { ids: string[] }
        expect(receipt.ids).toHaveLength(1)
        expect(activity.mock.calls.map(([event]) => event.status)).toEqual(['running', 'done'])
        expect(activity.mock.calls[1][0].references).toEqual([{ ...scope, id: receipt.ids[0], kind: 'node', label: '物料清单.md' }])
      } finally { release() }
    } finally {
      if (server) await server.close()
      server = null
      delete process.env.OXLYC_ELECTRON_USER_DATA_DIR
      delete process.env.OXLYC_PROJECTS_DIR
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})
