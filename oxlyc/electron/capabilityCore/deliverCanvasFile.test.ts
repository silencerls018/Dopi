import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { ensureToken } from './security'
import { readMcpPort } from './lockfile'
import { canvasScopeToken, beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { createCanvasMcpClient, type CanvasMcpResult } from '../ai/nativeCanvas/mcpClient'
import { providerCanvasTools } from '../ai/nativeCanvas/providerCanvasTools'
import { withCanvasDirectory } from '../ai/nativeCanvas/canvasDirectory'
import { CANVAS_DELIVER_FILE_TOOL as tool, CANVAS_DELIVER_FILE_METHOD as method, CANVAS_FILE_PREFIX } from '../shared/assistantFiles'
import { asksForCanvasFile } from '../shared/canvasFileRequest'
import { CANVAS_CHAT_ATTACHMENT_TOOL, preparePriorCanvasDocuments } from '../shared/canvasAttachments'
import { NATIVE_CANVAS_AGENTS } from '../shared/nativeCanvas'
import type { CanvasChatActivity } from '../shared/canvasChat'
import { deliverCanvasFile } from './deliverCanvasFile'
import { reviseSrt } from './canvasSubtitleDelivery'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() }, session: { defaultSession: {} } }))
vi.mock('../systemProxy', () => ({ applySystemProxy: vi.fn(async () => {}) }))
vi.mock('./lockfile', () => ({ readLiveInstance: () => null, writeMcpPort: () => undefined, readMcpPort: vi.fn(() => null) }))

let server: McpHttpServerHandle | undefined
let root: string, tmp: string, projectId: string
let release: (() => void) | undefined
const time1 = '00:00:12,166 --> 00:00:13,866'
const time2 = '00:00:14,333 --> 00:00:15,123'
const time3 = '00:20:01,566 --> 00:20:02,366'
const srt = ['1', time1, '第一句', '', '3', time2, '嗯嗯啊啊', '', '8', time3, '下句', ''].join('\r\n')
const attachment = () => ({ id: 'attached', fileName: 'original.srt', kind: 'file' as const, contentType: 'application/octet-stream',
  url: 'oxlyc-local://asset/' + projectId + '/assets/imported/original.srt' })

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-delivery-'))
  for (const dir of ['PROJECTS', 'SETTINGS', 'CAPABILITY']) vi.stubEnv('OXLYC_' + dir + '_DIR', path.join(tmp, dir))
  const core = await import('./core'), repository = await import('../projects/repository')
  projectId = core.createNamedProject('export test').id
  root = repository.projectDirById(projectId)!
  fs.mkdirSync(path.join(root, 'assets/imported'), { recursive: true })
  fs.writeFileSync(path.join(root, 'assets/imported/original.srt'), srt)
  ensureToken()
  server = await startMcpHttpServer()
  vi.mocked(readMcpPort).mockReturnValue(server.port)
})
afterEach(async () => {
  release?.()
  release = undefined
  await server?.close()
  server = undefined
  vi.mocked(readMcpPort).mockReturnValue(null)
  vi.unstubAllEnvs()
  fs.rmSync(tmp, { recursive: true, force: true })
})

function read(result: CanvasMcpResult) {
  const text = result.content?.[0]?.text
  expect(result.isError, text).not.toBe(true)
  return JSON.parse(text!)
}

it('reads original timestamps and issues a verified, non-destructive correction through the signed agent directory', async () => {
  for (const agent of ['hermes' as const, ...NATIVE_CANVAS_AGENTS]) {
    const scope = { projectId, agent, canvasId: 'canvas', threadId: 'chat-' + agent }
    const events: CanvasChatActivity[] = []
    const message = agent === 'codex' ? '原剧本里没有的全部去掉。然后把这个文件给我一份新的、优化后的' : '你直接给我文件呗'
    const uploaded = agent === 'codex'
    const files = uploaded ? [attachment()] : preparePriorCanvasDocuments([attachment()], projectId, scope.canvasId)
    const assetFeedback = uploaded ? undefined : 'independent'
    release = beginCanvasAssistantTurn({ ...scope, message, assetFeedback, ...(uploaded ? { attachments: files } : { priorDocuments: files }) },
      event => events.push(event))
    const signal = new AbortController().signal
    const connect = () => createCanvasMcpClient(scope, signal)
    const call = agent === 'hermes' ? async (name: string, args: unknown) => {
      const token = canvasScopeToken({ ...scope, attachmentReader: 'hermes', toolDirectory: true })
      const response = await fetch('http://127.0.0.1:' + server!.port + '/mcp/canvas', { method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      return (await response.json()).result as CanvasMcpResult
    } : agent === 'codex' ? withCanvasDirectory(connect).callTool :
      providerCanvasTools({ ...scope, agent, assetFeedback, message, projectRoot: root, skills: [], priorDocuments: files, signal,
        onEvent: () => {}, onApproval: async () => false }, connect).client.callTool
    const run = (name: string, args: unknown) => call('oxlyc_canvas_run', { name, arguments: agent === 'workbuddy' ? JSON.stringify(args) : args })
    const catalog = read(await call('oxlyc_canvas_directory', { topic: 'creative' }))
    expect(catalog.tools.map((item: { name: string }) => item.name)).toContain(tool)
    expect(catalog.guidance).toContain(tool)
    const sourceAttachmentId = files[0].id
    expect(read(await run(CANVAS_CHAT_ATTACHMENT_TOOL, { attachmentId: sourceAttachmentId })).text).toContain(time1)
    const fileName = agent + '.srt'
    const args = { fileName, sourceAttachmentId, edits: [{ cue: 2, text: '' }, { cue: 3, text: '第三句\n第二行' }] }
    const [first, retry] = await Promise.all([run(tool, args), run(tool, args)])
    const saved = read(first)
    expect(read(retry)).toEqual(saved)
    expect(saved).toMatchObject({ ok: true, fileName, path: CANVAS_FILE_PREFIX + fileName })
    expect(fs.readFileSync(path.join(root, saved.path), 'utf8')).toBe(['1', time1, '第一句', '', '2', time3, '第三句', '第二行', ''].join('\r\n'))
    expect(events.some(e => e.status === 'done' && e.deliveredFile?.projectId === projectId && e.deliveredFile.fileName === fileName)).toBe(true)
    release()
  }
  expect(fs.readFileSync(path.join(root, 'assets/imported/original.srt'), 'utf8')).toBe(srt)
  expect(fs.readdirSync(path.join(root, CANVAS_FILE_PREFIX))).toHaveLength(NATIVE_CANVAS_AGENTS.length + 1)
}, 30000)

it('exports text without an upload and prevents implicit grants, cross-project access and stale operations', async () => {
  const scope = { projectId, canvasId: 'canvas', agent: 'codex' }
  const signal = new AbortController().signal
  const request = { fileName: '剧本.txt', content: '第一场' }
  for (const message of ['这文件里面有时间码吗？', '不要生成文件，直接贴文本', '你能生成文件吗？', '给我看看这个文件', '分析附件']) {
    expect(asksForCanvasFile(message), message).toBe(false)
    release = beginCanvasAssistantTurn({ ...scope, message, attachments: [attachment()] })
    const client = createCanvasMcpClient(scope, signal)
    expect((await client.listTools()).some(entry => entry.name === tool)).toBe(false)
    await expect(client.callTool(tool, request)).rejects.toThrow('未知工具')
    release()
  }
  for (const assetFeedback of ['independent', 'readOnly'] as const) {
    const message = '请给我一个 TXT 文件'
    release = beginCanvasAssistantTurn({ ...scope, message, assetFeedback })
    const client = createCanvasMcpClient(scope, signal)
    const provider = providerCanvasTools({ ...scope, assetFeedback, message, projectRoot: root, skills: [], signal,
      agent: 'codex', onEvent: () => {}, onApproval: async () => false }, () => client)
    expect(provider.plainChat).toBe(false)
    expect(provider.instructions).toContain(tool)
    await expect(client.callTool(tool, { ...request, projectId: 'elsewhere' })).rejects.toThrow('其他项目')
    expect((await client.callTool(tool, { ...request, fileName: '../outside.txt' })).isError).toBe(true)
    const saved = read(await provider.client.callTool('oxlyc_canvas_run', { name: tool, arguments: request }))
    expect(fs.readFileSync(path.join(root, saved.path), 'utf8')).toBe(request.content)
    const params = scopedCanvasParams(scope, method, { request: { ...request, fileName: 'stale.txt' } })
    const pending = deliverCanvasFile(params)
    release()
    await expect(pending).rejects.toThrow()
    await expect(client.callTool(tool, request)).rejects.toThrow('未知工具')
  }
  expect(fs.readdirSync(path.join(root, CANVAS_FILE_PREFIX))).toHaveLength(2)
})

it('refuses changed or invented timestamps and invalid positions before any SRT is written', async () => {
  const scope = { projectId, canvasId: 'canvas', agent: 'codex' }
  release = beginCanvasAssistantTurn({ ...scope, message: '导出 SRT 字幕', attachments: [attachment()] })
  const client = createCanvasMcpClient(scope, new AbortController().signal)
  const args = { fileName: '优化.srt' }
  for (const attempt of [
    { content: srt.replace(time1, time2) }, { content: srt.replace('12,166', '10,123') },
    { sourceAttachmentId: 'expired', edits: [] }, { edits: [{ cue: 4, text: 'x' }] },
    { edits: [{ cue: 1, text: 'x' }, { cue: 1, text: 'y' }] }, { edits: [{ cue: 1, text: 'a\n\nb' }] },
    { edits: [], content: srt }, { edits: [], path: 'x' },
  ]) expect((await client.callTool(tool, { ...args, ...attempt })).isError).toBe(true)
  expect(fs.existsSync(path.join(root, CANVAS_FILE_PREFIX))).toBe(false)
  expect(reviseSrt(srt, { content: srt })).toBe(srt)
  const res = read(await client.callTool(tool, { ...args, edits: [{ cue: 3, text: '最后一句' }] }))
  expect(res.fileName).toBe(args.fileName)
})
