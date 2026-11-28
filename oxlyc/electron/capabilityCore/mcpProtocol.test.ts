import { expect, it, vi } from 'vitest'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { DRAMA_ANALYSIS_METHOD, DRAMA_ANALYSIS_TOOL } from '../shared/dramaAnalysisTool'
import { SCENE_CANVAS_TOOL } from '../shared/sceneCanvasTool'
import { VIDEO_ASSET_CATALOG_METHOD, VIDEO_ASSET_CATALOG_TOOL } from '../shared/videoAssetCatalogTool'
import { CANVAS_CREATIVE_SKILLS, CANVAS_CREATIVE_SKILL_TOOL } from '../shared/canvasCreativeSkills'

function client(options: Partial<McpTransport> = {}) {
  const invoke = vi.fn(async () => ({ name: 'scene-reference', title: '场景参考', content: '真实工具正文', version: 'hash' }))
  const responses: Array<{ id: number; result?: { tools?: Array<{ name: string; description?: string; inputSchema: unknown; annotations?: unknown }>; content?: Array<{ text: string }>; isError?: boolean }; error?: unknown }> = []
  const protocol = createMcpProtocol({ send: message => responses.push(message as typeof responses[number]), invoke, isAppOpen: () => true, ...options })
  let sequence = 0
  return { invoke, call: async (method: string, params = {}) => {
    const id = ++sequence
    protocol.handleIncoming({ jsonrpc: '2.0', id, method, params })
    await vi.waitFor(() => expect(responses.some(response => response.id === id)).toBe(true))
    return responses.find(response => response.id === id)!
  } }
}

it('exposes independent scene placement only on the scoped assistant connection', async () => {
  const scoped = client({ allowedMethods: CANVAS_ASSISTANT_METHODS, canvasTaskAuthorization: true })
  expect((await scoped.call('tools/list')).result?.tools?.map(t => t.name)).toContain(SCENE_CANVAS_TOOL)
  const args = { name: SCENE_CANVAS_TOOL, arguments: { projectId: 'p', action: 'place', scene: '1-3', nodeIds: ['n'] } }
  await scoped.call('tools/call', args)
  expect(scoped.invoke).toHaveBeenCalledWith('canvas.scene', { projectId: 'p', request: { action: 'place', scene: '1-3', nodeIds: ['n'] } })
  expect((await client().call('tools/call', args)).error).toBeDefined()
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
