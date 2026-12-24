import { expect, it, vi } from 'vitest'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'
import { buildToolResultPayload } from './mcpCanvasResults'
import { handleCapabilityApply } from '../../src/workbench/capability/capabilityApplyHandler'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { DRAMA_ANALYSIS_METHOD, DRAMA_ANALYSIS_TOOL } from '../shared/dramaAnalysisTool'
import { assetPromptRewriteTool } from '../shared/assetPromptRewriteTool'
import { organizeCanvasTool } from '../shared/organizeCanvasTool'
import { findCanvasNodesTool } from '../shared/findCanvasNodesTool'
import { generationTaskTool } from '../shared/generationTaskTool'
import { SCENE_CANVAS_TOOL } from '../shared/sceneCanvasTool'
import { VIDEO_ASSET_CATALOG_METHOD, VIDEO_ASSET_CATALOG_TOOL } from '../shared/videoAssetCatalogTool'
import { CANVAS_CREATIVE_SKILLS, CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'

it('keeps the local recovery handle and strips vendor and prompt data only for canvas generation receipts', async () => {
  const asset={id:'generation-a-1',type:'image',url:'generated',taskId:'remote-id',providerUrl:'remote-url',
    provenance:{prompt:'input-duplicate'}}
  const result={status:'succeeded',taskId:'generation-a',assets:[asset]}
  const reply=async (canvasTaskAuthorization:boolean) => {
    const payload=await buildToolResultPayload({canvasTaskAuthorization} as McpTransport,'oxlyc_generate',{},result)
    return JSON.parse((payload.content as Array<{text:string}>)[0].text)
  }
  expect(await reply(true)).toEqual({status:'succeeded',taskId:'generation-a',assets:[{id:asset.id,type:'image',url:'generated'}]})
  expect(await reply(false)).toEqual(result)
  expect(asset.taskId).toBe('remote-id')
})

function client(options: Partial<McpTransport> = {}) {
  const invoke = vi.fn(async () => ({ name: 'scene-reference', title: '场景参考', content: '真实工具正文', version: 'hash' }))
  const responses: Array<{ id: number; result?: { instructions?: string; tools?: Array<{ name: string; description?: string; inputSchema: unknown; annotations?: unknown }>; content?: Array<{ text: string }>; isError?: boolean }; error?: unknown }> = []
  const protocol = createMcpProtocol({ send: message => responses.push(message as typeof responses[number]), invoke, isAppOpen: () => true, ...options })
  let sequence = 0
  return { invoke, call: async (method: string, params = {}) => {
    const id = ++sequence
    protocol.handleIncoming({ jsonrpc: '2.0', id, method, params })
    await vi.waitFor(() => expect(responses.some(response => response.id === id)).toBe(true))
    return responses.find(response => response.id === id)!
  } }
}

it('only exposes original generation recovery on the authorized assistant route', async () => {
  const plain = client()
  const scoped = client({ allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true })
  const { name } = generationTaskTool
  expect((await plain.call('tools/list')).result!.tools!.some(tool => tool.name === name)).toBe(false)
  expect((await scoped.call('tools/list')).result!.tools!.some(tool => tool.name === name)).toBe(true)
  const args = { projectId: 'p', action: 'status', nodeId: 'n' }
  expect((await plain.call('tools/call', { name, arguments: args })).error).toBeTruthy()
  await scoped.call('tools/call', { name, arguments: args })
  expect(scoped.invoke).toHaveBeenCalledWith('generation.task', expect.objectContaining(args))
})

it.each(['image', 'video'])('preserves explicit %s category placement in the public schema and invocation', async kind => {
  const name = 'oxlyc_create_' + kind + '_node'
  const scoped = client({ allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true })
  const tools = (await scoped.call('tools/list')).result?.tools
  expect(tools?.find(t => t.name === name)?.inputSchema).toMatchObject({ properties: { categoryId: { type: 'string' } } })
  expect(tools?.find(t => t.name === 'oxlyc_add_nodes')?.inputSchema).toMatchObject({
    properties: { nodes: { items: { properties: { categoryId: { type: 'string' } } } } },
  })
  await scoped.call('tools/call', { name, arguments: { projectId: 'p', categoryId: 'prop', prompt: '草稿' } })
  expect(scoped.invoke).toHaveBeenCalledWith('canvas.addNodes', {
    projectId: 'p', nodes: [expect.objectContaining({ kind, categoryId: 'prop', prompt: '草稿' })],
  })
})

it.each([
  [DRAMA_ANALYSIS_TOOL, 'start', false], [assetPromptRewriteTool.name, 'read', true],
] as const)('sends one concise writing prompt after the %s UI received its catalog', async (name, action, hermesCanvasReceipts) => {
  const choices = [{ id: 'user:1', name: '写实' }]
  const result = { status: 'writing_skill_required', choices, sourceDocument: { title: '剧本.docx', attachmentId: 'old' },
    guide: '等待下一轮选择', instruction: '选择卡已显示' }
  const invoke = vi.fn().mockResolvedValueOnce({ ...result, question: { writingSkillPicker: true, sourceTitle: '剧本.docx', options: choices } })
    .mockResolvedValueOnce(result)
  const mcp = client({ projectDramaAnalysis: true, allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true, hermesCanvasReceipts, invoke })
  const call = () => mcp.call('tools/call', { name, arguments: { action } })
  expect(JSON.parse((await call()).result!.content![0].text)).toEqual({
    status: 'writing_skill_required', guide: '等待下一轮选择', instruction: '选择卡已显示', sourceTitle: '剧本.docx',
  })
  expect(JSON.parse((await call()).result!.content![0].text)).toEqual(result)
})

it('exposes a bounded scoped title search and preserves the explicit target for existing read authorization', async () => {
  const name = findCanvasNodesTool.name
  const pub = client()
  expect((await pub.call('tools/call', { name, arguments: { query: 'chair' } })).error).toBeDefined()
  const scoped = client({ allowedMethods: ['canvas.read'], canvasTaskAuthorization: true })
  expect((await scoped.call('tools/list')).result?.tools?.find(tool => tool.name === name)?.annotations).toEqual({ readOnlyHint: true })
  for (const args of [{ query: '  ' }, { query: 'chair', offset: -1 }, { query: 'chair', limit: 0 }, { query: 'chair', limit: 26 }]) {
    expect((await scoped.call('tools/call', { name, arguments: args })).result?.isError).toBe(true)
  }
  expect(scoped.invoke).not.toHaveBeenCalled()
  await scoped.call('tools/call', { name, arguments: { projectId: 'p', targetCanvasId: 'canvas2', query: ' chair ' } })
  expect(scoped.invoke).toHaveBeenCalledExactlyOnceWith('canvas.read', { projectId: 'p', targetCanvasId: 'canvas2', titleSearch: { query: 'chair', offset: 0, limit: 8 } })
})

it('organizes the bound whole canvas in one edit and keeps the general edit catalog available', async () => {
  const organization = { name: organizeCanvasTool.name, arguments: { projectId: 'p' } }
  const publicClient = client()
  const publicNames = (await publicClient.call('tools/list')).result?.tools?.map(tool => tool.name)
  expect(publicNames).toContain('oxlyc_edit_canvas')
  expect(publicNames).not.toContain(organizeCanvasTool.name)
  expect((await publicClient.call('tools/call', organization)).error).toBeDefined()
  const operations = [{ type: 'organize_by_category', mode: 'flow' }]
  expect((await publicClient.call('tools/call', { name: 'oxlyc_edit_canvas', arguments: { projectId: 'p', operations } })).result?.isError).toBe(true)
  const scoped = client({ allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true })
  const tool = (await scoped.call('tools/list')).result?.tools?.find(item => item.name === organizeCanvasTool.name)
  expect(tool?.inputSchema).toMatchObject({ properties: { mode: { enum: ['flow', 'type'] } } })
  expect(tool?.description).toContain('oxlyc_resolve_canvas_request')
  const bot = client({ projectCanvasTools: true, boundProjectId: 'p' })
  const botTool = (await bot.call('tools/list')).result?.tools?.find(item => item.name === organizeCanvasTool.name)
  expect(botTool?.description).toContain('制作流程')
  expect(botTool?.description).not.toContain('oxlyc_resolve_canvas_request')
  expect((await scoped.call('tools/call', { ...organization, arguments: { nodeIds: ['subset'] } })).result?.isError).toBe(true)
  expect((await scoped.call('tools/call', { ...organization, arguments: { mode: 'bogus' } })).result?.isError).toBe(true)
  expect(scoped.invoke).not.toHaveBeenCalled()
  await scoped.call('tools/call', organization)
  expect(scoped.invoke).toHaveBeenCalledExactlyOnceWith('canvas.edit', { projectId: 'p', operations })
  await bot.call('tools/call', { ...organization, arguments: { mode: 'type' } })
  expect(bot.invoke).toHaveBeenCalledExactlyOnceWith('canvas.edit', { projectId: 'p', operations: [{ ...operations[0], mode: 'type' }] })
})

it('returns prompt candidates as text and bound skill images as image blocks', async () => {
  const invoke = vi.fn().mockResolvedValueOnce({ candidateCount: 2 }).mockResolvedValueOnce({ mimeType: 'image/png', data: 'aGVsbG8=' })
  const mcp = client({ projectDramaAnalysis: true, allowedMethods: CANVAS_ASSISTANT_METHODS, invoke })
  const args = { action: 'submit', promptSkill: 'ksrmj', assetIds: ['one','two'], version: 'v',
    changes: [{ id: 'one', prompt: '山窗' }, { id: 'two', prompt: '暮云' }] }
  const submit = await mcp.call('tools/call', { name: assetPromptRewriteTool.name, arguments: args })
  expect(JSON.parse(submit.result!.content![0].text)).toEqual({ candidateCount: 2 })
  expect(invoke).toHaveBeenCalledWith(assetPromptRewriteTool.method, args)
  const image = await mcp.call('tools/call', { name: assetPromptRewriteTool.name, arguments: { action: 'material', promptSkill: 'ksrmj', path: 'example.png' } })
  expect(image.result?.content).toEqual([{ type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' }])
})

it.each([
  '排版期间任务或节点尺寸发生了变化，已保留原位置，请重新整理。',
  '整理期间画布已有变化，已保留最新内容，请重新整理。',
])('reports a layout snapshot change to Hermes as an unperformed operation (%s)', async message => {
  const invoke = vi.fn().mockRejectedValue(new Error(message))
  const scoped = client({ allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true, hermesCanvasReceipts: true, invoke })
  const response = await scoped.call('tools/call', { name: organizeCanvasTool.name, arguments: {} })
  expect(response.result?.isError).not.toBe(true)
  expect(JSON.parse(response.result!.content![0].text)).toMatchObject({ status: 'blocked', performed: false, reason: 'revision_changed', message })
  expect(invoke).toHaveBeenCalledOnce()
})

it('exposes independent scene placement only on the scoped assistant connection', async () => {
  const scoped = client({ allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true })
  expect((await scoped.call('initialize')).result?.instructions).toContain('在绑定项目内创建、复用和填写子项目')
  const tools = (await scoped.call('tools/list')).result?.tools || []
  expect(tools.map(t => t.name)).toEqual(expect.arrayContaining([SCENE_CANVAS_TOOL, 'oxlyc_create_video_node', 'oxlyc_add_nodes']))
  expect(tools.find(t => t.name === SCENE_CANVAS_TOOL)?.description).toContain('每集一个子项目')
  const restricted = client({ allowedMethods: ['canvas.read'], canvasTaskAuthorization: true })
  expect((await restricted.call('initialize')).result?.instructions).not.toContain('创建、复用和填写子项目')
  expect((await restricted.call('tools/list')).result?.tools?.some(t => t.name === SCENE_CANVAS_TOOL)).toBe(false)
  expect((await restricted.call('tools/call', { name: SCENE_CANVAS_TOOL, arguments: { action: 'place', scene: '第01集' } })).error).toBeDefined()
  const draft = { kind: 'video', key: 'shot-1', title: '窗边', prompt: '小霖推开窗。' }
  await scoped.call('tools/call', { name: SCENE_CANVAS_TOOL, arguments: { action: 'list' } })
  await scoped.call('tools/call', { name: SCENE_CANVAS_TOOL, arguments: { action: 'place', scene: '第01集' } })
  await scoped.call('tools/call', { name: SCENE_CANVAS_TOOL, arguments: { action: 'place', scene: '2-8', drafts: [draft] } })
  expect(scoped.invoke).toHaveBeenCalledWith('canvas.scene', { projectId: undefined, request: { action: 'list' } })
  expect(scoped.invoke).toHaveBeenCalledWith('canvas.scene', { projectId: undefined, request: { action: 'place', scene: '第01集' } })
  expect(scoped.invoke).toHaveBeenCalledWith('canvas.scene', { projectId: undefined, request: { action: 'place', scene: '2-8', drafts: [draft] } })
  const args = { name: SCENE_CANVAS_TOOL, arguments: { projectId: 'p', action: 'place', scene: '1-3', nodeIds: ['n'] } }
  await scoped.call('tools/call', args)
  expect(scoped.invoke).toHaveBeenCalledWith('canvas.scene', { projectId: 'p', request: { action: 'place', scene: '1-3', nodeIds: ['n'] } })
  expect((await client().call('tools/call', args)).error).toBeDefined()
})

it('delivers the background image placement and its deferred video write through MCP', async () => {
  const snapshot = { nodes: [{ id: 'shot', kind: 'video', title: '空镜', prompt: '冰面', locked: true, position: { x: 0, y: 0 } }], edges: [], groups: [] }
  const scoped = client({ allowedMethods: ['canvas.scene'], canvasTaskAuthorization: true, invoke: async (method, data) => {
    const plan = await handleCapabilityApply('canvas.plan-background-scene', { ...data, method, expectedCanvasId: 'scene',
      canvases: [{ id: 'scene', name: '冰场', snapshot }] }) as { result: unknown; changed: unknown[] }
    expect(plan.changed).toHaveLength(1)
    return plan.result
  } })
  const response = await scoped.call('tools/call', { name: SCENE_CANVAS_TOOL, arguments: { projectId: 'p', action: 'place', scene: 'scene',
    drafts: [{ key: 'opening', kind: 'image', title: '站位图', prompt: '空镜', blockingForVideoNodeId: 'shot', shotBlockingCue: { actors: [] } }] } })
  expect(response.result?.isError).toBeUndefined()
  const receipt = JSON.parse(response.result!.content![0].text)
  expect(receipt).toMatchObject({ canvasId: 'scene', scene: '冰场', changed: true,
    deferredVideoSync: [{ reason: 'node_locked', videoId: 'shot', imageNodeId: receipt.placed[0], message: expect.stringContaining('可继续出图') }] })
})

it('offers the published asset directory as a scoped, read-only tool and validates its page bounds', async () => {
  const scoped = client({ allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true })
  const tool = (await scoped.call('tools/list')).result?.tools?.find(t => t.name === VIDEO_ASSET_CATALOG_TOOL)
  expect(tool?.annotations).toEqual({ readOnlyHint: true })
  const call = (args: Record<string, unknown>) => ({ name: VIDEO_ASSET_CATALOG_TOOL, arguments: args })
  await scoped.call('tools/call', call({ projectId: 'p' }))
  expect(scoped.invoke).toHaveBeenCalledWith(VIDEO_ASSET_CATALOG_METHOD, { projectId: 'p', offset: 0, limit: 100 })
  await scoped.call('tools/call', call({ projectId: 'p', scene: '1-4', offset: 100, limit: 25 }))
  expect(scoped.invoke).toHaveBeenCalledWith(VIDEO_ASSET_CATALOG_METHOD, { projectId: 'p', scene: '1-4', offset: 100, limit: 25 })
  for (const args of [{ limit: 201 }, { offset: -1 }, { scene: '' }, { assets: [] }]) await scoped.call('tools/call', call(args))
  expect(scoped.invoke).toHaveBeenCalledTimes(2)
  expect((await client().call('tools/call', call({ projectId: 'p' }))).error).toBeDefined()
})

it('keeps the skill tool out of public, crew and other restricted catalogs and calls', async () => {
  for (const options of [{}, { allowedMethods: ['crew.work', 'canvas.read'] }, { allowedMethods: CANVAS_ASSISTANT_METHODS }]) {
    const mcp = client(options)
    expect((await mcp.call('tools/list')).result?.tools?.map(tool => tool.name)).not.toContain(CANVAS_CREATIVE_SKILL_TOOL)
    expect((await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: 'scene-reference' } })).error).toBeTruthy()
    expect(mcp.invoke).not.toHaveBeenCalled()
  }
})

it('passes only the selected canvas and text node from a start payload using the existing assistant schema', async () => {
  const mcp = client({ projectDramaAnalysis: true, allowedMethods: [DRAMA_ANALYSIS_METHOD] })
  const select = (payload: unknown) => mcp.call('tools/call', { name: DRAMA_ANALYSIS_TOOL, arguments: { action: 'start', mode: 'analysis', payload } })
  await select({ sourceCanvasId: 'canvas-1', sourceNodeId: 'script', projectId: 'other' })
  expect(mcp.invoke).toHaveBeenCalledWith(DRAMA_ANALYSIS_METHOD, { action: 'start', mode: 'analysis', sourceCanvasId: 'canvas-1', sourceNodeId: 'script' })
  await select({ sourceCanvasId: 'canvas-1' })
  expect(mcp.invoke).toHaveBeenCalledTimes(1)
})

it('delivers an authorized analysis reference as an MCP image content block', async () => {
  const picture = { mimeType: 'image/png', data: 'iVBORw==' }
  const invoke = vi.fn(async () => picture)
  const mcp = client({ projectDramaAnalysis: true, allowedMethods: [DRAMA_ANALYSIS_METHOD], invoke })
  const args = { action: 'reference', taskId: 'task', attachmentId: 'asset' }
  expect((await mcp.call('tools/call', { name: DRAMA_ANALYSIS_TOOL, arguments: args })).result)
    .toEqual({ content: [{ type: 'image', ...picture }] })
  expect(invoke).toHaveBeenCalledWith(DRAMA_ANALYSIS_METHOD, args)
})

it('advertises a stable read-only string schema on the dedicated canvas transport and returns the actual tool result', async () => {
  const mcp = client({ canvasCreativeSkills: true, allowedMethods: CANVAS_ASSISTANT_METHODS })
  const skill = (await mcp.call('tools/list')).result?.tools?.find(tool => tool.name === CANVAS_CREATIVE_SKILL_TOOL)
  expect(skill).toMatchObject({ annotations: { readOnlyHint: true }, inputSchema: { additionalProperties: false, required: ['name'], properties: { name: { type: 'string' } } } })
  expect(skill!.inputSchema).not.toHaveProperty('properties.name.enum')
  for (const entry of CANVAS_CREATIVE_SKILLS) expect(skill!.description).not.toContain(entry.name)
  const response = await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: 'scene-reference' } })
  expect(mcp.invoke).toHaveBeenCalledWith('canvas.skill', { name: 'scene-reference' })
  expect(JSON.parse(response.result!.content![0].text)).toEqual({ name: 'scene-reference', title: '场景参考', content: '真实工具正文', version: 'hash' })
})

it('accepts every current built-in name without changing the static tool schema', async () => {
  const mcp = client({ canvasCreativeSkills: true, allowedMethods: CANVAS_ASSISTANT_METHODS })
  for (const entry of CANVAS_CREATIVE_SKILLS) {
    expect((await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: entry.name } })).result?.isError).not.toBe(true)
    expect(mcp.invoke).toHaveBeenLastCalledWith('canvas.skill', { name: entry.name })
  }
})

it('passes a pinned package ID and its relative resource to the session-scoped Skill loader', async () => {
  const mcp = client({ canvasCreativeSkills: true, allowedMethods: CANVAS_ASSISTANT_METHODS })
  const args = { name: 'writing-bound:' + 'b'.repeat(64), resource: 'references/ink.md' }
  await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: args })
  expect(mcp.invoke).toHaveBeenCalledWith('canvas.skill', args)
  const continuation = { name: 'user:12345678-1234-1234-1234-123456789abc', resource: 'references/ink.md', offset: 15999 }
  await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: continuation })
  expect(mcp.invoke).toHaveBeenCalledWith('canvas.skill', continuation)
  expect((await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { ...args, name: 'writing-bound:any' } })).result?.isError).toBe(true)
})

it('rejects names outside the host allow-list and caller paths before invoking the loader', async () => {
  const mcp = client({ canvasCreativeSkills: true, allowedMethods: CANVAS_ASSISTANT_METHODS })
  for (const args of [{ name: '../outside' }, { name: 'unlisted-skill' }, { name: 'scene-reference', path: '/private' }, {}]) {
    expect((await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: args })).result?.isError).toBe(true)
  }
  expect(mcp.invoke).not.toHaveBeenCalled()
})

it('preserves the native client project binding for validation by the authenticated scope', async () => {
  const mcp = client({ canvasCreativeSkills: true, allowedMethods: CANVAS_ASSISTANT_METHODS })
  await mcp.call('tools/call', { name: CANVAS_CREATIVE_SKILL_TOOL, arguments: { name: 'scene-reference', projectId: 'bound-project' } })
  expect(mcp.invoke).toHaveBeenCalledWith('canvas.skill', { name: 'scene-reference', projectId: 'bound-project' })
})
