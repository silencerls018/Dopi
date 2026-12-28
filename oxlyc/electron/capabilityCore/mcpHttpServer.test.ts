import { describe, expect, it, vi } from 'vitest'
import { startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { ensureToken } from './security'
import { canvasScopeToken, canvasTurnScopeToken, beginCanvasAssistantTurn } from './canvasAssistantScope'
import { CANVAS_CREATIVE_SKILLS, CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../shared/canvasAttachments'
import { createCanvasMcpClient, type CanvasMcpResult } from '../ai/nativeCanvas/mcpClient'
import { providerCanvasTools } from '../ai/nativeCanvas/providerCanvasTools'
import { withCanvasDirectory } from '../ai/nativeCanvas/canvasDirectory'
import { withNativeModelCatalog } from '../ai/nativeCanvas/modelCatalog'
import type { CanvasChatActivity } from '../shared/canvasChat'
import { CANVAS_INTENT_TOOL, type CanvasEffect } from '../shared/canvasRequestIntent'
import { botCanvasToken, botDramaToken, CANVAS_BOT_MCP_PATH, DRAMA_BOT_MCP_PATH } from './dramaProjectBridge'
import { DRAMA_ANALYSIS_TOOL, dramaPromptPreviewLink, readDramaLibraryLink } from '../shared/dramaAnalysisTool'
import { ASSET_PROMPT_REWRITE_TOOL, WRITING_SELECTION_PATH } from '../shared/assetPromptRewriteTool'
import { SCENE_BLOCKING_TOOL } from '../shared/sceneBlockingTool'
import { BOT_SHOT_TOOL } from '../bots/shotBlockingTool'
import { NATIVE_CANVAS_AGENTS } from '../shared/nativeCanvas'
import { readMcpPort } from './lockfile'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { hermesProfileHome, registerOxlycMcpInHermes } from './hermesMcpRegistration'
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
import { unzipSync, zipSync } from 'fflate'

let server: McpHttpServerHandle | null = null

async function canvasToolCall(token: string, name: string, args: Record<string, unknown>, directory = false) {
  const params = { name, arguments: args }
  const response = await fetch(`http://127.0.0.1:${server!.port}/mcp/canvas`, { method: 'POST',
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: directory ? { name: 'oxlyc_canvas_run', arguments: params } : params }) })
  return (await response.json()).result as { isError?: boolean; content: { text: string }[] }
}

async function reviewRequest(token: string, userQuote: string, target: string, effects: CanvasEffect[], directory = false, nodeIds?: string[]) {
  const result = await canvasToolCall(token, CANVAS_INTENT_TOOL, { userQuote, target, effects, nodeIds }, directory)
  expect(canvasReply(result).status).toBe('ready')
}

function canvasReply(result: CanvasMcpResult) {
  const text = result.content?.[0]?.text
  expect(result.isError, text).not.toBe(true)
  if (!text) throw new Error('画布操作缺少回执')
  return JSON.parse(text)
}

it('asks before choosing a tied target or expanding a layout into deletion or generation at the real tool endpoint', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-intent-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
  const runtime = await import('../runtime')
  const vendor = vi.spyOn(runtime, 'runTask').mockRejectedValue(new Error('Unexpected generation'))
  let release: (() => void) | undefined
  try {
    const { createNamedProject } = await import('./core')
    const project = createNamedProject('澄清测试')
    ensureToken()
    server = await startMcpHttpServer()
    const scope = { projectId: project.id, canvasId: 'legacy', threadId: 'layout-test', agent: 'hermes' }
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const events: CanvasChatActivity[] = []
    const begin = (message: string) => {
      release?.()
      release = beginCanvasAssistantTurn({ ...scope, message }, event => events.push(event))
    }
    const call = (name: string, args: Record<string, unknown>) => canvasToolCall(token, name, args, true)
    const read = async () => JSON.parse((await call('oxlyc_read_canvas', {})).content[0].text).nodes as Array<{ id: string; position: { x: number; y: number } }>
    const move = (nodeId: string) => call('oxlyc_edit_canvas', { operations: [{ type: 'update', nodeId, position: { x: 321, y: 432 } }] })
    begin('创建两个片头节点')
    await reviewRequest(token, '创建两个片头节点', '新节点', ['create'], true)
    const created = await call('oxlyc_add_nodes', { nodes: [{ kind: 'image', title: '片头' }, { kind: 'video', title: '片头' }] })
    expect(created.isError, created.content[0].text).not.toBe(true)
    const [first, second] = JSON.parse(created.content[0].text).ids as string[]
    const before = await read()
    begin('把片头移到右边')
    expect((await call('oxlyc_find_canvas_nodes', { query: '片头' })).isError).not.toBe(true)
    await reviewRequest(token, '把片头移到右边', '片头', ['layout'], true, [first])
    expect(canvasReply(await move(first))).toMatchObject({ status: 'awaiting_user', performed: false })
    const question = events.filter(event => event.question).at(-1)?.question
    expect(question?.options.map(option => option.label)).toEqual([expect.stringContaining('图片'), expect.stringContaining('视频')])
    expect(question?.originCanvasId).toBe('legacy')
    const render = () => call('oxlyc_generate', { vendor: 'fixture', modelKey: 'fixture', intent: 'image', prompt: '片头' })
    const remove = () => call('oxlyc_delete_nodes', { nodeIds: [first] })
    for (const result of await Promise.all([render(), remove(), move(second)]))
      expect(canvasReply(result)).toMatchObject({ status: 'awaiting_user', performed: false })
    expect(await read()).toEqual(before)
    const answer = question!.options[1].value
    begin(answer)
    // Even if the provider omits the ID on resumption, the clicked target binds the write.
    await reviewRequest(token, answer, '片头', ['layout'], true)
    expect((await move(second)).isError).not.toBe(true)
    const after = await read()
    expect(after.find(node => node.id === first)).toEqual(before.find(node => node.id === first))
    expect(after.find(node => node.id === second)?.position).toEqual({ x: 321, y: 432 })
    expect(events.filter(event => event.question)).toHaveLength(1)
    expect(canvasReply(await remove())).toMatchObject({ status: 'awaiting_user', performed: false })
    expect(events.filter(event => event.question).at(-1)?.question?.options.map(option => option.label)).toEqual(['继续整理布局', '另外删除'])
    expect(canvasReply(await render())).toMatchObject({ status: 'awaiting_user', performed: false })
    expect(await read()).toEqual(after)
    expect(vendor).not.toHaveBeenCalled()
  } finally {
    release?.(); vendor.mockRestore(); await server?.close(); server = null
    vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('continues the drafting task across actual host writes, temporary edits and retries', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-draft-session-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
  let release: (() => void) | undefined
  try {
    const { createNamedProject } = await import('./core')
    const project = createNamedProject('连续写稿')
    ensureToken()
    server = await startMcpHttpServer()
    const scope = { projectId: project.id, canvasId: 'legacy', threadId: 'draft-session', agent: 'codex' }
    const token = canvasScopeToken(scope)
    const events: CanvasChatActivity[] = []
    const message = '分批新建视频节点，微调前两场切点，最后把第三场也写完'
    release = beginCanvasAssistantTurn({ ...scope, message }, event => events.push(event))
    const call = async (name: string, args: Record<string, unknown>) => canvasReply(await canvasToolCall(token, name, args))
    const add = (title: string) => call('oxlyc_add_nodes', { nodes: [{ kind: 'video', title, prompt: '远景' }] })
    await reviewRequest(token, '分批新建视频节点', '全剧草稿', ['create'])
    const a = (await add('第一场')).ids[0]
    const b = (await add('第二场')).ids[0]
    await reviewRequest(token, '微调前两场切点', '前两场', ['edit'], false, [a, b])
    expect(await call('oxlyc_set_node_prompt', { nodeId: a, prompt: '近景' })).toMatchObject({ changed: true })
    const c = (await add('第三场')).ids[0]
    expect(await call('oxlyc_set_node_prompt', { nodeId: c, prompt: '特写' })).toMatchObject({ changed: true })
    const { nodes } = await call('oxlyc_read_canvas', {})
    expect(nodes.map((node: {id: string}) => node.id)).toEqual([a, b, c])
    expect(events.filter(event => event.status === 'error' || event.question)).toEqual([])
  } finally {
    release?.()
    await server?.close()
    server = null
    vi.unstubAllEnvs()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('keeps a Hermes whole-canvas workflow in the reviewed project, including empty nodes and repeat requests', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-workflow-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
  let release: (() => void) | undefined
  const renderer = await import('./rendererBridge')
  const { checkCanvasConnections } = await import('../../src/workbench/capability/checkCanvasConnections')
  const bridge = vi.spyOn(renderer, 'requestRenderer').mockImplementation(async (op, data) => {
    expect(op).toBe('canvas.check-connections')
    return checkCanvasConnections(data as Record<string, unknown>)
  })
  try {
    const { createNamedProject } = await import('./core')
    const project = createNamedProject('流程整理')
    ensureToken()
    server = await startMcpHttpServer()
    const scope = { projectId: project.id, canvasId: 'legacy', threadId: 'workflow-layout', agent: 'hermes' }
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const events: CanvasChatActivity[] = []
    const begin = async (message: string, effects: CanvasEffect[]) => {
      release?.()
      release = beginCanvasAssistantTurn({ ...scope, message }, event => events.push(event))
      await reviewRequest(token, message, '当前整张画布', effects, true)
    }
    const call = async (name: string, args: Record<string, unknown> = {}) => canvasReply(await canvasToolCall(token, name, args, true))
    await begin('建立图片节点并连线', ['create', 'connect'])
    const { ids: [result, source] } = await call('oxlyc_add_nodes', {
      nodes: [{ kind: 'image', title: '结果', x: 0, y: 0 }, { kind: 'image', title: '来源', x: 2500, y: 0 }],
    })
    expect(await call('oxlyc_connect_nodes', { connections: [{ source, target: result }] })).toMatchObject({ edgeIds: [expect.any(String)], skipped: [] })
    expect(bridge).toHaveBeenCalledOnce()
    await begin('整理画布', ['layout'])
    const first = await call('oxlyc_organize_canvas')
    expect(first.results[0]).toMatchObject({ mode: 'flow', overlapCount: 0 })
    expect(first.results[0].movedCount).toBeGreaterThan(0)
    const { nodes } = await call('oxlyc_read_canvas')
    expect(nodes).toHaveLength(2)
    expect(nodes.map((n: { id: string }) => n.id)).toEqual([result, source])
    expect(nodes[1].position.x).toBeLessThan(nodes[0].position.x)
    expect((await call('oxlyc_organize_canvas')).results[0].movedCount).toBe(0)
    expect(events.filter(event => event.status === 'error' || event.question)).toHaveLength(0)
  } finally {
    bridge.mockRestore()
    release?.(); await server?.close(); server = null
    vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('creates a new picture beside an existing shot and resumes a confirmed creation without asking again', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-resume-create-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
  let release: (() => void) | undefined
  try {
    const { createNamedProject } = await import('./core')
    const project = createNamedProject('站位图确认回归')
    ensureToken()
    server = await startMcpHttpServer()
    const scope = { projectId: project.id, canvasId: 'legacy', threadId: 'create-blocking', agent: 'hermes' }
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const events: CanvasChatActivity[] = []
    const begin = (message: string) => {
      release?.()
      release = beginCanvasAssistantTurn({ ...scope, message }, event => events.push(event))
    }
    const call = (name: string, args: Record<string, unknown>) => canvasToolCall(token, name, args, true)
    const target = '镜中被掀开的幕帘'
    const other = '下一镜'
    begin('创建两个视频镜头')
    await reviewRequest(token, '创建两个视频镜头', '新镜头', ['create'], true)
    const setup = await call('oxlyc_add_nodes', { nodes: [{ kind: 'video', title: target }, { kind: 'video', title: other }] })
    expect(setup.isError, setup.content[0].text).not.toBe(true)
    const [anchor, unrelated] = JSON.parse(setup.content[0].text).ids as string[]
    const request = '在「镜中被掀开的幕帘」旁新建站位图图片节点'
    const addPicture = (title: string) => call('oxlyc_create_image_node', { title, prompt: '绘制人物站位。' })

    // The selected video is the location of a new node. It does not have to appear in a create call.
    begin(request)
    await reviewRequest(token, request, target, ['create'], true, [anchor])
    const created = await addPicture('首张站位草稿')
    expect(created.isError, created.content[0].text).not.toBe(true)
    expect(events.filter(event => event.question)).toHaveLength(0)

    // If the caller goes outside the reviewed scope, continuing the original task restores the same review.
    begin(request)
    await reviewRequest(token, request, target, ['create'], true, [anchor])
    const duplicateOther = () => call('oxlyc_edit_canvas', { operations: [{ type: 'duplicate', nodeIds: [unrelated] }] })
    expect(canvasReply(await duplicateOther())).toMatchObject({ status: 'awaiting_user', performed: false })
    const question = events.find(event => event.question)!.question!
    expect(question.options[0].label).toBe('继续新建内容')
    begin('关于“' + question.prompt + '”：' + question.options[0].value)
    // The assistant can keep its original quote and omit IDs on the resumed review.
    await reviewRequest(token, request, target, ['create'], true)
    const wrong = await duplicateOther()
    expect(canvasReply(wrong)).toMatchObject({ status: 'blocked', performed: false, reason: 'target_out_of_scope',
      reviewed: { nodeIds: [anchor] } })
    const resumed = await addPicture('确认后的站位草稿')
    expect(resumed.isError, resumed.content[0].text).not.toBe(true)
    expect(events.filter(event => event.question)).toHaveLength(1)
    const canvas = JSON.parse((await call('oxlyc_read_canvas', {})).content[0].text)
    expect(canvas.nodes.map((node: {title: string}) => node.title)).toEqual([target, other, '首张站位草稿', '确认后的站位草稿'])
  } finally {
    release?.(); await server?.close(); server = null
    vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('resumes a confirmed A/B plan correction after repeated denials without marking the Hermes tool server unhealthy', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-resume-scene-plan-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
  let release: (() => void) | undefined
  try {
    const { createNamedProject } = await import('./core')
    const { projectDirById } = await import('../projects/repository')
    const { inspectSceneBlocking, saveSceneBlocking } = await import('../sceneBlocking/store')
    const { id: projectId } = createNamedProject('帘内外站位回归')
    const root = projectDirById(projectId)!
    const file = path.join(root, '.oxlyc/project.json')
    const project = JSON.parse(fs.readFileSync(file, 'utf8'))
    const canvasId = 'room-canvas'
    const sceneId = '01'
    const sceneDraft = (slot: 'A' | 'B') => ({ id: 'draft-' + slot, kind: 'image', title: '站位 ' + slot,
      position: { x: 0, y: 0 }, prompt: '旧站位图', meta: { sceneBlockingSceneId: sceneId, sceneBlockingSlot: slot } })
    const script = ['SC01 宴会厅洗手间 夜 内', 'Julian 站在幕帘外。', 'SC02 宴会大厅 夜 内', '宾客交谈。']
    project.payload.workbenchDocument = { contentJson: { type: 'doc', content: script.map(text =>
      ({ type: 'paragraph', content: [{ type: 'text', text }] })) } }
    project.payload.generationCanvases = [{ id: canvasId, name: sceneId, snapshot: {
      nodes: [sceneDraft('A'), sceneDraft('B'), { id: 'shot-1', kind: 'video', title: '01-1 幕帘', prompt: '他停在幕帘前。', position: { x: 0, y: 0 } }],
      edges: [], groups: [],
    } }]
    project.payload.activeGenerationCanvasId = canvasId
    project.payload.generationCanvas = project.payload.generationCanvases[0].snapshot
    fs.writeFileSync(file, JSON.stringify(project))
    const frame = (prompt: string) => ({ prompt, description: prompt, actors: [], anchors: [] })
    const initial = saveSceneBlocking(root, { projectId, sceneId, expectedRevision: 0,
      patch: { canvasId, A: frame('旧起始站位'), B: frame('旧调度后站位'), movement: '他靠近幕帘。' } })

    ensureToken()
    server = await startMcpHttpServer()
    const scope = { projectId, canvasId, threadId: 'confirmed-scene-plan', agent: 'hermes' }
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const events: CanvasChatActivity[] = []
    const begin = (message: string) => {
      release?.()
      release = beginCanvasAssistantTurn({ ...scope, message }, event => events.push(event))
    }
    const call = async (name: string, args: Record<string, unknown>) => canvasReply(await canvasToolCall(token, name, args, true))
    const request = '保存本场站位计划，让 Julian 在幕帘外，更新起始和调度后两张站位草稿。'
    const ids = ['draft-A', 'draft-B']
    begin(request)
    expect(await call(CANVAS_INTENT_TOOL, { userQuote: request, target: '本场计划和两张站位草稿', effects: ['edit'], nodeIds: ids }))
      .toMatchObject({ status: 'ready', nodeIds: ids })
    expect(await call('oxlyc_delete_nodes', { nodeIds: ['shot-1'] })).toMatchObject({ status: 'awaiting_user', performed: false })
    const question = events.find(event => event.question)!.question!
    begin('关于“' + question.prompt + '”：' + question.options.find(option => option.id === 'original')!.value)

    const approved = { target: '本场计划和两张站位草稿', effects: ['edit'], nodeIds: ids }
    expect(await call('oxlyc_delete_nodes', { nodeIds: ['shot-1'] }))
      .toMatchObject({ status: 'blocked', performed: false, reason: 'review_required', reviewed: approved })
    const plan = await call(SCENE_BLOCKING_TOOL, { action: 'read', sceneId })
    const update = { action: 'save', sceneId, expectedRevision: plan.revision, sourceRevision: plan.sourceRevision,
      patch: { A: frame('Julian 在帘外的起始站位'), B: frame('Julian 在帘外的调度后站位'), movement: '他停在幕帘外。' } }
    expect(await call(CANVAS_INTENT_TOOL, { ...approved, userQuote: '缩写过的按钮文案', nodeIds: [...ids, 'shot-1'] }))
      .toMatchObject({ status: 'blocked', performed: false, reason: 'target_out_of_scope', reviewed: approved })
    expect(await call(SCENE_BLOCKING_TOOL, { ...update, patch: { ...update.patch, bindings: { 'shot-1': 'B' } } }))
      .toMatchObject({ status: 'blocked', performed: false, reason: 'target_out_of_scope', reviewed: approved })
    expect(await call(SCENE_BLOCKING_TOOL, { ...update, expectedRevision: 0 }))
      .toMatchObject({ status: 'blocked', performed: false, reason: 'revision_changed' })
    expect(inspectSceneBlocking(root, { projectId, sceneId }).record).toEqual(initial.record)

    expect(await call(CANVAS_INTENT_TOOL, { ...approved, userQuote: '缩写过的按钮文案' }))
      .toMatchObject({ status: 'ready', ...approved })
    const saved = await call(SCENE_BLOCKING_TOOL, update)
    expect(saved.record).toMatchObject({ ...update.patch, revision: initial.record!.revision + 1, bindings: {} })
    expect(saved.drafts).toEqual([{ nodeId: ids[0], slot: 'A' }, { nodeId: ids[1], slot: 'B' }])
    expect(events.filter(event => event.question)).toHaveLength(1)
    expect(events).toContainEqual(expect.objectContaining({ status: 'error', message: expect.stringContaining('节点范围') }))
  } finally {
    release?.()
    await server?.close()
    server = null
    vi.unstubAllEnvs()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it('asks when the chosen writer disappears and resumes an attached Word script with the new package on the next turn', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-drama-writer-'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
  let release: (() => void) | undefined
  try {
    const { createNamedProject } = await import('./core')
    const { projectDirById } = await import('../projects/repository')
    const { setWritingDirectory, listDirectoryWritingSkills } = await import('../dramaAssets/writingDirectory')
    const project = createNamedProject('雨夜候车室')
    const root = projectDirById(project.id)!
    const media = path.join(root, 'assets', 'imported')
    fs.mkdirSync(media, { recursive: true })
    const bytes = zipSync({
      '[Content_Types].xml': Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'),
      '_rels/.rels': Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'),
      'word/document.xml': Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>SC01 候车室 夜 内</w:t></w:r></w:p><w:p><w:r><w:t>雨打在站牌上。</w:t></w:r></w:p></w:body></w:document>'),
    })
    fs.writeFileSync(path.join(media, '01.docx'), bytes)
    const document = { id: 'attachment-1', fileName: '01.docx', kind: 'file' as const, sizeBytes: bytes.length,
      contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      url: 'oxlyc-local://asset/' + project.id + '/assets/imported/01.docx' }
    const writers = path.join(tmp, 'writers')
    fs.mkdirSync(writers)
    setWritingDirectory(writers)
    for (const name of ['ink', 'film']) {
      fs.writeFileSync(path.join(writers, name + '.md'), '---\nname: ' + name + '\ndescription: Test writer\n---\nRules for ' + name)
    }
    const { setProjectPromptSkill } = await import('../dramaAssets/writingSettings')
    const oldWriter = path.join(writers, 'retired.md')
    fs.writeFileSync(oldWriter, '# Retired writer\nold rules')
    setProjectPromptSkill(root, project.id, listDirectoryWritingSkills().find(row => row.fileName === 'retired.md')!.id)
    fs.unlinkSync(oldWriter)
    ensureToken()
    server = await startMcpHttpServer()
    const url = 'http://127.0.0.1:' + server.port + '/mcp/canvas'
    const scope = { projectId: project.id, canvasId: 'main', threadId: 'breakdown', agent: 'hermes' }
    const activity: CanvasChatActivity[] = []
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const run = async (args: Record<string, unknown>) => {
      const reply = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_canvas_run',
          arguments: { name: DRAMA_ANALYSIS_TOOL, arguments: args } } }) })
      const { result } = await reply.json()
      expect(result.isError, result.content[0].text).not.toBe(true)
      return JSON.parse(result.content[0].text)
    }
    release = beginCanvasAssistantTurn({ ...scope, message: '拆资产并一起写提示词', attachments: [document] }, entry => activity.push(entry))
    await reviewRequest(token, '拆资产并一起写提示词', '附件剧本', ['edit'], true)
    const pending = await run({ action: 'start', mode: 'full' })
    expect(pending.taskId).toBeUndefined()
    expect(pending.libraryLink).toBeUndefined()
    const question = activity.find(entry => entry.kind === 'question')?.question
    expect(question?.prompt).toContain('全剧资产')
    expect(question?.options.some(option => option.label.includes('ink'))).toBe(true)
    // The host sends the writer directory to the UI once. Verify the visible choice still carries the bound ID.
    expect(pending).toMatchObject({ status: 'writing_skill_required', sourceTitle: '01.docx' })
    expect(pending.choices).toBeUndefined()
    const film = listDirectoryWritingSkills().find(writer => writer.name === 'film')!
    const answer = question!.options.find(option => option.label === 'film')!
    expect(answer.value).toContain(JSON.stringify(film.id))
    expect(fs.existsSync(path.join(root, '.oxlyc/drama-analysis'))).toBe(false)
    release()
    release = beginCanvasAssistantTurn({ ...scope, message: answer.value, priorDocuments: [{ ...document, id: 'previous-1' }] }, entry => activity.push(entry))
    await reviewRequest(token, answer.value, '附件剧本', ['edit'], true)
    const job = await run({ action: 'start', mode: 'full', promptSkill: film.id, attachmentId: 'previous-1' })
    expect(job.nextUnit.text).toContain('雨打在站牌上')
    expect(job.libraryLink).toContain('?task=' + job.taskId)
    expect(await run({ action: 'material', taskId: job.taskId, path: 'writing/SKILL.md' })).toMatchObject({
      text: expect.stringContaining('Rules for film'),
    })
    release()
    activity.length = 0
    release = beginCanvasAssistantTurn({ ...scope, message: '拆资产', attachments: [document] }, entry => activity.push(entry))
    await reviewRequest(token, '拆资产', '附件剧本', ['edit'], true)
    const list = await run({ action: 'start', mode: 'full', promptSkill: 'deleted-rule', rememberPromptSkill: true })
    expect(list).toMatchObject({ mode: 'analysis', status: 'collecting', nextUnit: { text: expect.stringContaining('雨打在站牌上') } })
    expect(list.taskId).not.toBe(job.taskId)
    expect(activity.some(entry => entry.kind === 'question')).toBe(false)
    release()
    const scoped = '拆第二集第一场的资产\n第一集\nSC01 车站 夜 内\n甲。\n第二集\nSC01 茶馆 夜 内\n乙。\nSC02 长街 夜 外\n丙。'
    release = beginCanvasAssistantTurn({ ...scope, message: scoped }, entry => activity.push(entry))
    await reviewRequest(token, '拆第二集第一场的资产', '茶馆', ['edit'], true)
    const tea = await run({ action: 'start', episode: '第一集', scenes: ['02'] })
    expect(tea).toMatchObject({ total: 1, scope: expect.stringContaining('第二集'), nextUnit: { text: expect.stringContaining('乙。') } })
    expect(tea.nextUnit.text).not.toMatch(/甲。|丙。/u)
    expect((await run({ action: 'start' })).taskId).toBe(tea.taskId)
    release()
    const fresh = '废弃旧任务，重新开一份全剧拆解并写新卡提示词'
    const dopi = { projectId: project.id, canvasId: 'main', threadId: 'new-draft', agent: 'dopi' }
    release = beginCanvasAssistantTurn({ ...dopi, message: fresh, attachments: [document] }, entry => activity.push(entry))
    const local = canvasTurnScopeToken(dopi)
    await reviewRequest(local, fresh, '全剧资产拆解和新卡提示词', ['create'])
    const draft = canvasReply(await canvasToolCall(local, DRAMA_ANALYSIS_TOOL, {
      action: 'start', mode: 'full', attachmentId: document.id, rules: '人物正脸，场景俯拍。',
    }))
    expect(draft).toMatchObject({ status: 'collecting', mode: 'full', nextUnit: { text: expect.stringContaining('雨打在站牌上') } })
    expect([list.taskId, tea.taskId, job.taskId]).not.toContain(draft.taskId)
    release()
    const copy = { ...document, id: 'another-upload', url: document.url.replace('/01.docx', '/copy.docx') }
    fs.writeFileSync(path.join(media, 'copy.docx'), bytes)
    const copies = { ...dopi, threadId: 'repeat-uploads', message: fresh, priorDocuments: [document, copy] }
    release = beginCanvasAssistantTurn(copies)
    const retry = canvasTurnScopeToken(copies)
    await reviewRequest(retry, fresh, '全剧资产拆解和新卡提示词', ['create'])
    const start = { action: 'start', mode: 'full', rules: '人物正脸，场景俯拍。' }
    expect(canvasReply(await canvasToolCall(retry, DRAMA_ANALYSIS_TOOL, start))).toMatchObject({ taskId: draft.taskId })
    release()
    const contents = unzipSync(bytes)
    const xml = Buffer.from(contents['word/document.xml']).toString()
    const different = zipSync({ ...contents, 'word/document.xml': Buffer.from(xml.replace('雨打在站牌上', '雪落在站牌上')) })
    fs.writeFileSync(path.join(media, 'copy.docx'), different)
    const versions = { ...copies, threadId: 'different-versions' }
    release = beginCanvasAssistantTurn(versions)
    const compare = canvasTurnScopeToken(versions)
    await reviewRequest(compare, fresh, '全剧资产拆解和新卡提示词', ['create'])
    expect(canvasReply(await canvasToolCall(compare, DRAMA_ANALYSIS_TOOL, start))).toMatchObject({ status: 'source_required' })
  } finally {
    release?.(); await server?.close(); server = null
    vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true })
  }
})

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
    const instruction = '保存剧本及站位并放置站位图，再拆解资产。'
    release = beginCanvasAssistantTurn({ ...scope, message: instruction })
    const native = canvasTurnScopeToken(scope), bot = botDramaToken(project.id, token)
    await reviewRequest(native, instruction, '剧本与站位图', ['edit', 'create'])
    const call = async (route: string, token: string, args: Record<string, unknown>) =>
      (await (await request(route, token, 'tools/call', { name: DRAMA_ANALYSIS_TOOL, arguments: args })).json()).result
    const decode = (reply: { isError?: boolean; content: { text: string }[] }) => {
      expect(reply.isError, reply.content[0].text).not.toBe(true)
      return JSON.parse(reply.content[0].text)
    }
    expect((await request(DRAMA_BOT_MCP_PATH, token, 'tools/list', {})).status).toBe(401)
    expect((await request('/mcp', bot, 'tools/list', {})).status).toBe(401)
    const canvasBot = botCanvasToken(project.id, token)
    expect((await request(CANVAS_BOT_MCP_PATH, bot, 'tools/list', {})).status).toBe(401)
    expect((await request('/mcp', canvasBot, 'tools/list', {})).status).toBe(401)
    const projectTools = (await (await request(CANVAS_BOT_MCP_PATH, canvasBot, 'tools/list', {})).json()).result.tools
    expect(projectTools.map((tool: {name: string}) => tool.name)).toContain('oxlyc_manage_canvas_scenes')
    expect(projectTools.find((tool: {name: string}) => tool.name === 'oxlyc_read_canvas').inputSchema.required).not.toContain('projectId')
    const scopedCall = async (name: string, args: Record<string, unknown> = {}) =>
      (await (await request(CANVAS_BOT_MCP_PATH, canvasBot, 'tools/call', { name, arguments: args })).json()).result
    createNamedProject('另一个项目')
    expect(decode(await scopedCall('oxlyc_list_projects')).projects.map((p: {id: string}) => p.id)).toEqual([project.id])
    expect((await scopedCall('oxlyc_read_canvas')).isError).not.toBe(true)
    expect((await scopedCall('oxlyc_read_canvas', { projectId: 'other' })).isError).toBe(true)
    expect((await (await request(DRAMA_BOT_MCP_PATH, bot, 'tools/list', {})).json()).result.tools.map((t: { name: string }) => t.name).sort())
      .toEqual([DRAMA_ANALYSIS_TOOL, ASSET_PROMPT_REWRITE_TOOL, SCENE_BLOCKING_TOOL, BOT_SHOT_TOOL].sort())
    const crossProject = { name: ASSET_PROMPT_REWRITE_TOOL, arguments: { action: 'read', projectId: 'other' } }
    const publishedTools = async (route: string, credentials: string) =>
      (await (await request(route, credentials, 'tools/list', {})).json()).result.tools
    const actions = (tools: { name: string; inputSchema: { properties: { action: { enum: string[] } } } }[], name: string = ASSET_PROMPT_REWRITE_TOOL) =>
      tools.find(t => t.name === name)?.inputSchema.properties.action.enum
    expect(actions(await publishedTools(DRAMA_BOT_MCP_PATH, bot), DRAMA_ANALYSIS_TOOL)).not.toContain('publish')
    expect(actions(await publishedTools('/mcp/canvas', native), DRAMA_ANALYSIS_TOOL)).toContain('publish')
    expect(actions(await publishedTools(DRAMA_BOT_MCP_PATH, bot))).toEqual(['read', 'material', 'submit', 'read_card'])
    expect(actions(await publishedTools('/mcp/canvas', native))).toContain('update_card')
    const direct = { name: ASSET_PROMPT_REWRITE_TOOL, arguments: { action: 'update_card', assetId: 'card', version: 'v', edits: { zh: '成品' } } }
    const botWrite = (await (await request(DRAMA_BOT_MCP_PATH, bot, 'tools/call', direct)).json()).result
    expect(botWrite.isError).toBe(true)
    expect(botWrite.content[0].text).toContain('候选')
    for (const [route, credentials] of [[DRAMA_BOT_MCP_PATH, bot], ['/mcp/canvas', native]]) {
      expect((await (await request(route, credentials, 'tools/call', crossProject)).json()).result.isError).toBe(true)
    }
    expect((await (await request('/mcp', token, 'tools/call', crossProject)).json()).error).toBeTruthy()
    const shot = async (route:string, credentials:string, args:Record<string,unknown>) =>
      (await (await request(route,credentials,'tools/call',{name:BOT_SHOT_TOOL,arguments:args})).json()).result
    expect(decode(await shot(DRAMA_BOT_MCP_PATH,bot,{action:'scenes'})).entries.length).toBeGreaterThan(0)
    expect((await shot(DRAMA_BOT_MCP_PATH,bot,{action:'scenes',projectId:'other'})).isError).toBe(true)
    expect((await shot(DRAMA_BOT_MCP_PATH,bot,{action:'generate',targetCanvasId:'first',videoId:'v',imageNodeId:'i',intent:'video'})).isError).toBe(true)
    expect((await request('/mcp',token,'tools/list',{})).status).toBe(200)
    for (const [route,credentials] of [['/mcp',token],['/mcp/canvas',native]]) {
      const tools=(await (await request(route,credentials,'tools/list',{})).json()).result.tools
      expect(tools.some((t:{name:string}) => t.name === BOT_SHOT_TOOL)).toBe(false)
    }
    const blocking = async (route: string, token: string, args: Record<string, unknown>) =>
      (await (await request(route, token, 'tools/call', { name: SCENE_BLOCKING_TOOL, arguments: args })).json()).result
    expect((await blocking(DRAMA_BOT_MCP_PATH, bot, { action:'list',projectId:'other' })).isError).toBe(true)
    const inventory = decode(await blocking(DRAMA_BOT_MCP_PATH, bot, { action:'list' }))
    expect(inventory.scenes.map((s:{sceneId:string}) => s.sceneId)).toEqual(['01'])
    const reading = decode(await blocking('/mcp/canvas',native,{action:'read',sceneId:'01'}))
    expect(reading.sourceText).toContain('钟声响起')
    expect(reading.skill).toContain('45°')
    const plan = { action:'save',sceneId:'01',expectedRevision:0,sourceRevision:reading.sourceRevision,
      patch:{movement:'',A:{prompt:'灰色候车室，45°俯拍',description:'空场',actors:[],anchors:[{label:'圆钟',x:50,y:20}]}} }
    const saved = decode(await blocking(DRAMA_BOT_MCP_PATH,bot,plan))
    const retried = decode(await blocking('/mcp/canvas',native,plan))
    expect(retried.record.revision).toBe(saved.record.revision)
    expect(decode(await blocking('/mcp/canvas',native,{action:'read',sceneId:'01',shotKey:'scene-default'}))).toMatchObject({ readyA: false, shotDirection: expect.stringContaining('空场') })
    const uploaded = {action:'register',title:'聊天中的新剧本',script:'第1集\nSC07 车站\n他在站台等候。\n第2集\nSC07 客厅\n她打开了门。'}
    const registered = decode(await blocking(DRAMA_BOT_MCP_PATH,bot,uploaded))
    expect(decode(await blocking('/mcp/canvas',native,uploaded))).toEqual(registered)
    const linked = decode(await blocking('/mcp/canvas',native,{action:'list',sourceKey:registered.sourceKey}))
    expect(linked.scenes.map((s:{sceneId:string}) => s.sceneId)).toEqual(['1-07','2-07'])
    const original = decode(await blocking('/mcp/canvas',native,{action:'read',sceneId:'2-07',sourceKey:registered.sourceKey}))
    const saveChat = {...plan,sceneId:'2-07',sourceKey:registered.sourceKey,sourceRevision:original.sourceRevision}
    decode(await blocking('/mcp/canvas',native,saveChat))
    const changed = {...uploaded,script:uploaded.script.replace('打开了门','关上了门')}
    expect((await blocking(DRAMA_BOT_MCP_PATH,bot,changed)).isError).toBe(true)
    decode(await blocking(DRAMA_BOT_MCP_PATH,bot,{...changed,expectedSourceRevision:registered.revision}))
    const resumedChat = decode(await blocking(DRAMA_BOT_MCP_PATH,bot,{action:'read',sceneId:'2-07'}))
    expect(resumedChat.sourceText).toContain('关上了门')
    expect(resumedChat.sourceIssue).toContain('修改')
    expect((await blocking('/mcp/canvas',native,saveChat)).isError).toBe(true)
    const other = decode(await blocking('/mcp/canvas',native,{...uploaded,title:'另一份同场号的剧本'}))
    const otherSource = {sourceKey:other.sourceKey,sceneId:'2-07'}
    const conflictList = decode(await blocking(DRAMA_BOT_MCP_PATH,bot,{action:'list',sourceKey:other.sourceKey}))
    const conflicting = conflictList.scenes.find((s:{sceneId:string}) => s.sceneId==='2-07')
    expect(conflicting).toMatchObject({status:'source_conflict',readyA:false,readyB:false})
    expect(conflicting).not.toHaveProperty('revision')
    for (const args of [{action:'read'}, {action:'read',shotKey:'shot-1'}, saveChat, {action:'place',expectedRevision:1}]) {
      const rejected = await blocking('/mcp/canvas',native,{...args,...otherSource})
      expect(rejected.isError).toBe(true)
      expect(rejected.content[0].text).toContain('另一份剧本')
    }
    expect(decode(await blocking(DRAMA_BOT_MCP_PATH,bot,{action:'read',sceneId:'2-07',sourceKey:registered.sourceKey})).record.source.sourceKey).toBe(registered.sourceKey)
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
    const publish = { action: 'publish', taskId: job.taskId, revision: receipt.revision }
    expect((await call(DRAMA_BOT_MCP_PATH, bot, publish)).isError).toBe(true)
    expect((await call('/mcp/canvas', native, publish)).isError).toBe(true)
    const { importDramaMasterTable } = await import('../shared/drama/model')
    const { writeDramaDocument, readDramaDocument } = await import('../dramaAssets/libraryStore')
    const oldPrompt = '旧铜钟，侧面刻有细纹。'.repeat(300)
    const library = importDramaMasterTable({ ...payload, assets: { ...payload.assets, 道具资产: [['圆钟', '场次 01', oldPrompt]] } })
    expect(writeDramaDocument(root, project.id, 0, { library }).ok).toBe(true)
    const rewrite = async (route: string, credentials: string, args: Record<string, unknown>) =>
      decode((await (await request(route, credentials, 'tools/call', { name: ASSET_PROMPT_REWRITE_TOOL, arguments: args })).json()).result)
    const selectionInfo = await rewrite('/mcp/canvas', native, { action: 'material', path: WRITING_SELECTION_PATH })
    expect(selectionInfo).toMatchObject({ name: expect.any(String), ruleSource: expect.any(String) })
    expect(selectionInfo.assets).toBeUndefined()
    expect(selectionInfo.text).toBeUndefined()
    const card = library.assets.find(asset => asset.category === 'prop')!
    const selection = { assetIds: [card.id], promptSkill: '' }
    const read = await rewrite('/mcp/canvas', native, { ...selection, action: 'read' })
    expect(read.assets).toMatchObject([{ id: card.id, hasCandidate: false }])
    const input = await rewrite(DRAMA_BOT_MCP_PATH, bot, { action: 'material', path: read.assets[0].contextMaterial.path })
    expect(JSON.parse(input.text)).toMatchObject({ id: card.id, currentPrompt: oldPrompt })
    const submitted = await rewrite(DRAMA_BOT_MCP_PATH, bot, { ...selection, action: 'submit', version: read.version, changes: [{ id: card.id, prompt: '铜壳圆钟，白色表盘' }] })
    expect(submitted.libraryLink).toContain(dramaPromptPreviewLink(project.id))
    expect(readDramaLibraryLink(dramaPromptPreviewLink(project.id), project.id)).toEqual({ projectId: project.id, openRewrite: true })
    expect(readDramaLibraryLink(dramaPromptPreviewLink(project.id), 'another')).toBeNull()
    const reread = await rewrite('/mcp/canvas', native, { ...selection, action: 'read' })
    expect(reread.assets).toMatchObject([{ id: card.id, hasCandidate: true }])
    expect(readDramaDocument(root, project.id).revision).toBe(1)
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
      release = beginCanvasAssistantTurn({ ...turn, message: '拆解分场剧本' })
      const token = agent === 'hermes' ? canvasScopeToken({ ...turn, attachmentReader: 'hermes' }) : canvasTurnScopeToken(turn)
      await reviewRequest(token, '拆解分场剧本', '分场剧本', ['edit'])
      const advertised = (await (await request('/mcp/canvas', token, 'tools/list', {})).json()).result.tools
      expect(advertised.some((tool: { name: string }) => tool.name === DRAMA_ANALYSIS_TOOL), agent).toBe(true)
      expect(advertised.some((tool: { name: string }) => tool.name === ASSET_PROMPT_REWRITE_TOOL), agent).toBe(true)
      expect(decode(await call('/mcp/canvas', token, selected)).taskId, agent).toBe(fromNode.taskId)
      release()
    }
    const draftScope = { ...scope, threadId: 'drama-draft-' + crypto.randomUUID() }
    release = beginCanvasAssistantTurn(draftScope)
    const draft = canvasTurnScopeToken(draftScope)
    const draftTools = (await (await request('/mcp/canvas', draft, 'tools/list', {})).json()).result.tools
    expect(draftTools.some((tool: { name: string }) => tool.name === DRAMA_ANALYSIS_TOOL)).toBe(false)
    expect(draftTools.some((tool: { name: string }) => tool.name === ASSET_PROMPT_REWRITE_TOOL)).toBe(false)
    expect(draftTools.some((tool: { name: string }) => tool.name === SCENE_BLOCKING_TOOL)).toBe(false)
    expect((await (await request('/mcp/canvas', draft, 'tools/call', { name: DRAMA_ANALYSIS_TOOL, arguments: { action: 'start' } })).json()).error).toBeTruthy()
  } finally {
    release?.(); await server?.close(); server = null
    vi.unstubAllEnvs(); fs.rmSync(tmp, { recursive: true, force: true })
  }
})

it.each(['hermes', ...NATIVE_CANVAS_AGENTS] as const)('publishes the chosen empty-prompt list once through a new %s turn and checks its receipt', async agent => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-analysis-publish-'))
  for (const key of ['PROJECTS', 'SETTINGS', 'CAPABILITY']) vi.stubEnv('OXLYC_' + key + '_DIR', path.join(tmp, key))
  let release: (() => void) | undefined
  try {
    const { createNamedProject } = await import('./core')
    const { projectDirById } = await import('../projects/repository')
    const { readDramaDocument } = await import('../dramaAssets/libraryStore')
    const { id: projectId } = createNamedProject('清单入库'), root = projectDirById(projectId)!
    const file = path.join(root, '.oxlyc/project.json'), doc = JSON.parse(fs.readFileSync(file, 'utf8'))
    doc.payload.generationCanvases = [{ id: 'first', name: '1-1', snapshot: { nodes: [
      { id: 'script', kind: 'text', title: '车站剧本', prompt: 'SC01 候车室 夜 内\n钟声响起。' },
    ] } }]
    fs.writeFileSync(file, JSON.stringify(doc))
    ensureToken()
    server = await startMcpHttpServer()
    vi.mocked(readMcpPort).mockReturnValue(server.port)
    const scope = { projectId, canvasId: 'first', threadId: 'asset-chat', agent }
    const events: CanvasChatActivity[] = []
    const begin = async (message: string, userQuote: string) => {
      release?.()
      release = beginCanvasAssistantTurn({ ...scope, message }, activity => events.push(activity))
      // Hermes exposes the directory over HTTP. Native connectors wrap the per-turn client locally.
      const signal = new AbortController().signal
      const connect = () => createCanvasMcpClient(scope, signal)
      const getDirectory = () => {
        if (agent === 'hermes') {
          const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
          return (name: string, args: Record<string, unknown>) => canvasToolCall(token, name, args)
        }
        if (agent === 'codex') return withCanvasDirectory(() => withNativeModelCatalog(connect())).callTool
        return providerCanvasTools({ ...scope, agent, projectRoot: root, message, skills: [], signal,
          onEvent: () => {}, onApproval: async () => false }, connect).client.callTool
      }
      const directory = getDirectory()
      const catalog = canvasReply(await directory('oxlyc_canvas_directory', { tool: DRAMA_ANALYSIS_TOOL }))
      expect(catalog.tools[0].inputSchema.properties.action.enum).toContain('publish')
      const run = (name: string, args: Record<string, unknown>) =>
        directory('oxlyc_canvas_run', { name, arguments: agent === 'workbuddy' ? JSON.stringify(args) : args })
      expect(canvasReply(await run(CANVAS_INTENT_TOOL, { userQuote, target: '候车室清单', effects: ['edit'] })).status).toBe('ready')
      return { analysis: (args: Record<string, unknown>) => run(DRAMA_ANALYSIS_TOOL, args), run }
    }
    const refused = (result: CanvasMcpResult, reason: string) => {
      if (agent === 'hermes') expect(canvasReply(result)).toMatchObject({ status: 'blocked', performed: false, reason })
      else expect(result.isError).toBe(true)
    }
    const { analysis: first } = await begin('只拆清单，不写提示词', '只拆清单')
    const job = canvasReply(await first({ action: 'start', mode: 'analysis', payload: { sourceCanvasId: 'first', sourceNodeId: 'script' } }))
    const payload = { meta: { title: '候车室' }, roles: [], rows: [], assets: { 人物资产: [], 场景资产: [], 道具资产: [['圆钟', '场次 01', '']] },
      scene_index: [{ sc: '01', scname: '候车室', props: ['圆钟'] }], source_check: { '01': [{ quote: '钟声响起。', props: ['圆钟'] }] } }
    const { taskId, revision } = canvasReply(await first({ action: 'submit', taskId: job.taskId, unitId: job.nextUnit.unitId, payload }))
    const publish = { action: 'publish', taskId, revision }, status = { action: 'status', taskId }
    const { invokeProjectDrama } = await import('./dramaProjectBridge')
    await expect(invokeProjectDrama(projectId, 'drama.analysis', publish)).rejects.toThrow('项目 BOT')
    await expect(invokeProjectDrama(projectId, 'drama.analysis', publish, true)).rejects.toThrow('过期')
    expect(canvasReply(await first(status)).status).toBe('analysis')
    refused(await first(publish), 'action_not_requested')
    const { analysis: paused } = await begin('把拆解清单保存到全剧资产库，先不要执行', '保存到全剧资产库')
    expect(canvasReply(await paused(status)).status).toBe('analysis')
    refused(await paused(publish), 'action_not_requested')
    expect(readDramaDocument(root, projectId).revision).toBe(0)
    const { analysis: second, run } = await begin('关于“你说的『加入资产库』具体指哪个？”：把全剧资产库里的 analysis 分析草稿正式发布为 published 入库资产卡（提示词留空，用我自己的图）',
      '正式发布为 published 入库资产卡')
    const repeated = await run('oxlyc_ask_user', { question: '你要把清单放在哪里？', options: [
      { id: 'library', label: '正式入库', value: '把清单加入全剧资产库' },
      { id: 'canvas', label: '画布分组', value: '只建画布节点' },
    ] })
    refused(repeated, 'delivery_already_chosen')
    if (agent !== 'hermes') expect(repeated.content?.[0].text).toContain('无需再问')
    expect(events.some(event => event.kind === 'question')).toBe(false)
    refused(await second(publish), 'review_required')
    expect(canvasReply(await second(status))).toMatchObject({ taskId, revision, status: 'analysis' })
    refused(await second({ ...publish, revision: revision + 1 }), 'review_required')
    expect(readDramaDocument(root, projectId).document?.appliedAnalysisTasks).toBeUndefined()
    expect(canvasReply(await second(publish))).toMatchObject({ taskId, status: 'published', added: 1, totalAssets: 1, alreadyPublished: false })
    expect(events.at(-1)).toMatchObject({ status: 'done', dramaTaskId: taskId, message: expect.stringContaining('新增 1 项') })
    expect(canvasReply(await second(status)).status).toBe('published')
    expect(canvasReply(await second(publish))).toMatchObject({ status: 'published', added: 0, alreadyPublished: true })
    expect(events.at(-1)?.message).toContain('未重复添加')
    const { analysis: nextTurn } = await begin('拆解资产，直接加入全剧资产库，不用写提示词', '直接加入全剧资产库')
    expect(canvasReply(await nextTurn(status)).status).toBe('published')
    expect(canvasReply(await nextTurn(publish))).toMatchObject({ status: 'published', added: 0, alreadyPublished: true })
    const { analysis: saveList } = await begin('把拆解清单保存到全剧资产库，提示词留空', '保存到全剧资产库')
    expect(canvasReply(await saveList(status)).status).toBe('published')
    expect(canvasReply(await saveList(publish))).toMatchObject({ added: 0, alreadyPublished: true })
    expect(readDramaDocument(root, projectId).revision).toBe(1)
    expect(readDramaDocument(root, projectId).document).toMatchObject({ appliedAnalysisTasks: [taskId], library: { assets: [{ prompt: '' }] } })
    const pasted = '帮我拆资产\nSC02 车厢 夜 内\n乘客捡起车票。'
    const { analysis: direct } = await begin(pasted, '帮我拆资产')
    const source = canvasReply(await direct({ action: 'start', mode: 'full', promptSkill: 'invalid-provider-default' }))
    expect(source).toMatchObject({ status: 'collecting', mode: 'analysis', nextUnit: { text: 'SC02 车厢 夜 内\n乘客捡起车票。' } })
    expect(source.materialPaths).not.toContain('writing/SKILL.md')
    expect(readDramaDocument(root, projectId).revision).toBe(1)
    const ticket = { meta: { title: '车厢' }, roles: [], rows: [], assets: { 人物资产: [], 场景资产: [], 道具资产: [['车票', '场次 02', '']] },
      scene_index: [{ sc: '02', scname: '车厢', props: ['车票'] }], source_check: { '02': [{ quote: '乘客捡起车票。', props: ['车票'] }] } }
    const submit = { action: 'submit', taskId: source.taskId, unitId: source.nextUnit.unitId, payload: ticket }
    const published = canvasReply(await direct(submit))
    expect(published).toMatchObject({ status: 'published', added: 1, totalAssets: 2, reviewCount: 0 })
    expect(published.libraryLink).not.toContain('?task=')
    expect(events.at(-1)).toMatchObject({ dramaPublished: true, message: expect.stringContaining('新增 1 项') })
    expect(canvasReply(await direct(submit)).status).toBe('published')
    expect(canvasReply(await direct({ action: 'start' })).status).toBe('published')
    expect(events.some(event => event.kind === 'question')).toBe(false)
    expect(readDramaDocument(root, projectId)).toMatchObject({ revision: 2, document: { appliedAnalysisTasks: [taskId, source.taskId],
      generation: {}, library: { assets: [{ canonicalName: '圆钟', prompt: '' }, { canonicalName: '车票', prompt: '' }] } } })
    expect(fs.readFileSync(file, 'utf8')).toBe(JSON.stringify(doc))
  } finally {
    vi.mocked(readMcpPort).mockReturnValue(null)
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
      release = beginCanvasAssistantTurn({ ...scope, message: '安装这个写词 Skill', attachments: [{ id: 'upload', kind: 'file', fileName: 'writing.zip', contentType: 'application/zip', url: `oxlyc-local://asset/${project.id}/assets/imported/writing.zip` }] })
      const token = agent === 'hermes' ? canvasScopeToken({ ...scope, attachmentReader: 'hermes' }) : canvasTurnScopeToken(scope)
      await reviewRequest(token, '安装这个写词 Skill', 'writing.zip', ['install'])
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
    // Same package names, distinct installed Skills. Only the current selection is valid.
    const [old, selected] = skills.listNativeCanvasSkills()
    const scope = { projectId: project.id, canvasId: 'hermes', agent: 'hermes', threadId: 'switch' }
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const events: CanvasChatActivity[] = []
    release = beginCanvasAssistantTurn({ ...scope, skillId: selected.id }, event => events.push(event))
    const run = (name: string, args: Record<string, unknown>) => canvasToolCall(token, name, args, true).then(canvasReply)
    const blocked = await Promise.all(Array.from({ length: 5 }, (_, i) =>
      run(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: 'hermes-old', archiveEntry: `old/references/${i}.md` })))
    const selectedSkill = { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: selected.id } }
    for (const receipt of blocked) {
      expect(receipt).toMatchObject({ status: 'blocked', performed: false, reason: 'attachment_unavailable', selectedSkill })
      expect(receipt).not.toHaveProperty('content')
    }
    expect(await run(CANVAS_CREATIVE_SKILL_TOOL, { name: old.id })).toMatchObject({
      status: 'blocked', performed: false, reason: 'skill_not_selected', selectedSkill,
    })
    expect(await run(CANVAS_CREATIVE_SKILL_TOOL, { name: selected.id, resource: 'old/references/example.md' })).toMatchObject({
      status: 'blocked', performed: false, reason: 'skill_resource_unavailable', selectedSkill,
    })
    expect(JSON.stringify(events)).not.toContain(selected.id)
    expect(events.filter(event => event.status === 'error')).toHaveLength(7)
    expect(await run(selectedSkill.name, selectedSkill.arguments)).toMatchObject({
      name: selected.id, files: expect.arrayContaining(['references/example.md']),
    })
    expect(await run(selectedSkill.name, { name: selected.id, resource: 'references/example.md' })).toMatchObject({ content: 'Example' })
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
    const scope = { projectId: project.id, canvasId: 'attachment-canvas', threadId: 'native-chat', agent: 'codex' }
    release = beginCanvasAssistantTurn({ ...scope, attachments: [{ id: 'script', kind: 'file', fileName: 'script.sql', contentType: 'application/octet-stream', url: `oxlyc-local://asset/${project.id}/assets/imported/script.sql` }] })
    const token = canvasTurnScopeToken(scope), hermes = { projectId: project.id, canvasId: scope.canvasId, threadId: 'hermes-chat' }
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
    const refused = canvasReply((await call('tools/call', { name: CANVAS_CHAT_ATTACHMENT_TOOL, arguments: { attachmentId: attached[0].id } }, scopedHermesToken)).result)
    expect(refused).toMatchObject({ status: 'blocked', performed: false, reason: 'attachment_unavailable' })
    expect(refused).not.toHaveProperty('selectedSkill')
    expect(JSON.stringify(refused)).not.toContain(attached[0].id)
    expect(JSON.stringify(refused)).not.toContain('原始对白')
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
    release = beginCanvasAssistantTurn({ ...scope, message: '生成一张测试图片' })
    server = await startMcpHttpServer()
    await reviewRequest(canvasTurnScopeToken(scope), '生成一张测试图片', '新图片', ['generate'])
    generation = fetch(`http://127.0.0.1:${server.port}/mcp/canvas`, { method: 'POST', headers: { authorization: `Bearer ${canvasTurnScopeToken(scope)}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_generate', arguments: { projectId: project.id, vendor: 'fixture', modelKey: 'fixture', intent: 'image', prompt: 'fixture' } } }) })
      .then(async response => ({ status: response.status, body: await response.json() }))
    await Promise.race([started, generation.then(reply => { throw new Error(`Generation did not reach the vendor: ${JSON.stringify(reply)}`) })])
    const discovery = await fetch(`http://127.0.0.1:${server.port}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 22, method: 'tools/list' }), signal: AbortSignal.timeout(1500) }).then(response => response.json())
    expect(discovery.id).toBe(22)
    const publicNames = discovery.result.tools.map((tool: { name: string }) => tool.name)
    expect(publicNames).toContain('oxlyc_generation_status')
    expect(publicNames).not.toContain('oxlyc_ask_user')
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
  it('runs the Hermes directory over the scoped protocol and preserves its tool results and lease errors', async () => {
    ensureToken()
    const scope = { projectId: 'directory-project', canvasId: 'board', threadId: 'chat' }
    const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
    const release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes' })
    server = await startMcpHttpServer()
    const request = async (method: string, params: Record<string, unknown>) => {
      const res = await fetch(`http://127.0.0.1:${server!.port}/mcp/canvas`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      return (await res.json()).result
    }
    try {
      expect((await request('tools/list', {})).tools.map((tool: { name: string }) => tool.name)).toEqual(['oxlyc_canvas_directory', 'oxlyc_canvas_run'])
      const discovery = await request('tools/call', { name: 'oxlyc_canvas_directory', arguments: { tool: CANVAS_CREATIVE_SKILL_TOOL } })
      expect(JSON.parse(discovery.content[0].text).tools[0].inputSchema).toBeDefined()
      const read = () => request('tools/call', { name: 'oxlyc_canvas_run', arguments: { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: CANVAS_CREATIVE_SKILLS[0].name } } })
      expect((await read()).isError).not.toBe(true)
      release()
      expect((await read()).isError).toBe(true)
    } finally { release(); await server.close(); server = null }
  })
  it.skipIf(!process.env.OXLYC_TEST_MCP_PYTHON)('real Hermes exposes the two directory tools and reads the selected Skill after five stale archive requests', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes-directory-'))
    const scope = { projectId: 'directory-project', canvasId: 'board', threadId: 'sdk-chat' }
    vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(home, 'caps'))
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(home, 'settings'))
    let release: (() => void) | undefined
    try {
      const { installNativeCanvasSkillPackage } = await import('../ai/nativeCanvas/skills')
      const { describeNativeSkill } = await import('../ai/nativeCanvas/skillPackage')
      const { skill } = installNativeCanvasSkillPackage(describeNativeSkill([
        { relativePath: 'SKILL.md', bytes: Buffer.from('# Current\nRead references/example.md') },
        { relativePath: 'references/example.md', bytes: Buffer.from('Current reference') },
      ], 'current'))
      ensureToken()
      const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
      release = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', skillId: skill.id })
      server = await startMcpHttpServer()
      const name = 'canvas_0123456789abcdef0000_v11'
      fs.writeFileSync(path.join(home, 'config.yaml'), JSON.stringify({
        platform_toolsets: { api_server: [name] }, tools: { tool_search: { enabled: 'off' } },
        mcp_servers: { [name]: { url: `http://127.0.0.1:${server.port}/mcp/canvas`, headers: { Authorization: `Bearer ${token}` }, enabled: true } },
      }))
      const python = process.env.OXLYC_TEST_MCP_PYTHON!
      const result = await promisify(execFile)(python, [path.resolve('scripts/check-hermes-mcp-multiplex.py'), home], {
        windowsHide: true, timeout: 45000,
        env: { ...await prepareHermesNetworkEnvironment(python, process.env), HERMES_HOME: home,
          PYTHONIOENCODING: 'utf-8', TEST_MCP_DIRECTORY: '1', TEST_MCP_SKILL: CANVAS_CREATIVE_SKILLS[0].name, TEST_SELECTED_SKILL: skill.id },
      })
      expect(result.stdout).toContain('Hermes directory and scoped execution')
    } finally {
      release?.()
      await server?.close(); server = null
      vi.unstubAllEnvs()
      fs.rmSync(home, { recursive: true, force: true })
    }
  }, 50000)
  it.skipIf(!process.env.OXLYC_TEST_MCP_PYTHON)('real native Hermes BOT profiles run signed project analysis with isolated project routing', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-drama-hermes-'))
    vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(tmp, 'projects'))
    vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(tmp, 'settings'))
    vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(tmp, 'caps'))
    try {
      const { createNamedProject } = await import('./core')
      const { projectDirById } = await import('../projects/repository')
      const { ensureBotDramaServer, projectBotHome, projectBotProfileHome } = await import('../bots/projectBotHome')
      const { ensureProjectScopePlugin } = await import('../ai/hermes/projectScopePlugin')
      const { projectBoardId } = await import('../kanban/projectBoard')
      const project = createNamedProject('BOT 原生发现'), dir = projectDirById(project.id)!
      const file = path.join(dir, '.oxlyc', 'project.json'), document = JSON.parse(fs.readFileSync(file, 'utf8'))
      document.payload.workbenchDocument = { contentJson: { type: 'doc', content: ['SC01 内 夜', '红伞撑开。', 'SC02 外 日', '旧伞收起。']
        .map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) } }
      fs.writeFileSync(file, JSON.stringify(document))
      const scope = { id: project.id, dir, storage: dir }
      server = await startMcpHttpServer()
      const homes = ['production-designer', 'film-director', 'custom-profile', 'storyboard-artist'].map(profile => {
        const home = projectBotProfileHome(scope, profile)
        fs.mkdirSync(home, { recursive: true })
        fs.writeFileSync(path.join(home, 'config.yaml'), 'model: test\nplugins:\n  isolation: host\n')
        ensureBotDramaServer(scope, profile, server!.port, ensureToken())
        ensureProjectScopePlugin(home)
        return home
      })
      fs.writeFileSync(path.join(projectBotHome(scope), 'oxlyc-project.json'), JSON.stringify({
        projectId: project.id, directory: dir, boardId: projectBoardId(project.id),
      }))
      const python = process.env.OXLYC_TEST_MCP_PYTHON!
      const { stdout } = await promisify(execFile)(python, [path.resolve('scripts/check-hermes-mcp-multiplex.py'), ...homes], {
        windowsHide: true, timeout: 60_000, env: { ...await prepareHermesNetworkEnvironment(python, process.env),
          HERMES_HOME: tmp, PYTHONIOENCODING: 'utf-8', TEST_MCP_DRAMA: '1' },
      })
      expect(stdout).toContain('PASS: production-designer scoped breakdown with original Skill')
      expect(stdout).toContain('PASS: storyboard-artist project blocking')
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
      const homes = profiles.map(profile => {
        const home = hermesProfileHome(profile, tmp)
        fs.mkdirSync(home, { recursive: true })
        fs.writeFileSync(path.join(home, 'config.yaml'), JSON.stringify({
          // The official Webapp uses CLI tools for oxlyc. The other profiles use api_server.
          // Keep their explicit CLI opt-out. Registration must never override no_mcp.
          platform_toolsets: { cli: profile === 'oxlyc' ? ['oxlyc'] : ['no_mcp'], api_server: ['oxlyc'] }, mcp_servers: {},
        }))
        expect(registerOxlycMcpInHermes({
          url: `http://127.0.0.1:${server!.port}/mcp`, token: ensureToken(), profile, homeDir: tmp, officialWebapp: true,
        })?.installed).toBe(true)
        return home
      })
      const result = await promisify(execFile)(process.env.OXLYC_TEST_MCP_PYTHON!, [
        path.resolve('scripts/check-hermes-mcp-multiplex.py'), ...homes,
      ], { windowsHide: true, timeout: 180000, env: { ...networkEnv, HERMES_HOME: tmp, PYTHONIOENCODING: 'utf-8', TEST_MCP_EDIT: '1' } })
      expect(result.stdout.match(/PASS: .* real Hermes canvas catalog/g)).toHaveLength(profiles.length)
      expect(result.stdout.match(/PASS: .* real Hermes canvas edit/g)).toHaveLength(profiles.length)
    } finally {
      await server.close()
      server = null
      if (previousProjectsDir === undefined) delete process.env.OXLYC_PROJECTS_DIR
      else process.env.OXLYC_PROJECTS_DIR = previousProjectsDir
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  }, 190000)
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
      expect(names).toContain('oxlyc_find_canvas_nodes')
      expect(names).toContain('oxlyc_organize_canvas')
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
      const scope = { projectId, canvasId: 'legacy' }, activity = vi.fn(), release = beginCanvasAssistantTurn({ ...scope, message: '新建物料清单文本节点' }, activity)
      try {
        const response = await fetch(`http://127.0.0.1:${server.port}/mcp/canvas`, { method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${canvasScopeToken(scope)}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'oxlyc_read_canvas', arguments: {} } }) })
        const native = await response.json() as { result: { content: { text: string }[] } }
        expect(JSON.parse(native.result.content[0].text)).toMatchObject({ nodes: readParsed.nodes, promptsLoaded: false })
        expect(activity.mock.calls.map(([event]) => event.status)).toEqual(['running', 'done'])
        expect(activity.mock.calls[1][0].references).toBeUndefined()
        activity.mockClear()
        await reviewRequest(canvasScopeToken(scope), '新建物料清单文本节点', '物料清单', ['create'])
        const createdResponse = await fetch(`http://127.0.0.1:${server.port}/mcp/canvas`, { method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${canvasScopeToken(scope)}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'oxlyc_add_nodes', arguments: { nodes: [{ kind: 'text', title: '物料清单.md', prompt: '仅创建文本，不调用模型' }] } } }) })
        const createdBody = await createdResponse.json() as { result: { content: { text: string }[] } }
        const receipt = JSON.parse(createdBody.result.content[0].text) as { ids: string[] }
        expect(receipt.ids).toHaveLength(1)
        const nodeActivity = activity.mock.calls.map(([event]) => event).filter(event => event.toolName === 'oxlyc_add_nodes')
        expect(nodeActivity.map(event => event.status)).toEqual(['running', 'done'])
        expect(nodeActivity[1].references).toEqual([{ ...scope, id: receipt.ids[0], kind: 'node', label: '物料清单.md' }])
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
