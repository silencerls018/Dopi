import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { ensureToken } from './security'
import { readMcpPort } from './lockfile'
import { canvasScopeToken, beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { createCanvasMcpClient, type CanvasMcpResult } from '../ai/nativeCanvas/mcpClient'
import { withCanvasDirectory } from '../ai/nativeCanvas/canvasDirectory'
import { CANVAS_PROCESS_VIDEO_TOOL as tool, CANVAS_PROCESS_VIDEO_METHOD as method, CANVAS_FILE_PREFIX, isCanvasDeliveryFileName } from '../shared/assistantFiles'
import { doubaoChatAttachmentError } from '../shared/canvasAttachments'
import { canvasVideoRequest } from '../shared/canvasVideoRequest'
import { deliveredCanvasFile, type CanvasChatActivity } from '../shared/canvasChat'
import { resolveAssistantFile } from '../workspace/assistantFile'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { probeAttachmentVideo } from './canvasAttachmentMedia'
import { processCanvasVideo } from './processCanvasVideo'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), getAppPath: () => process.cwd() }, session: { defaultSession: {} } }))
vi.mock('../systemProxy', () => ({ applySystemProxy: vi.fn(async () => {}) }))
vi.mock('./lockfile', () => ({ readLiveInstance: () => null, writeMcpPort: () => undefined, readMcpPort: vi.fn(() => null) }))

let server: McpHttpServerHandle | undefined
let root: string, tmp: string, projectId: string, source: string
let release: (() => void) | undefined
const attachment = () => ({ id: 'sample', fileName: '样本.mp4', kind: 'file' as const, contentType: 'video/mp4',
  url: 'oxlyc-local://asset/' + projectId + '/assets/imported/sample.mp4' })
const scope = (agent = 'dopi') => ({ projectId, agent, canvasId: 'canvas', threadId: 'chat-' + agent })
const args = { attachmentId: 'sample' }

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-video-'))
  for (const dir of ['PROJECTS', 'SETTINGS', 'CAPABILITY']) vi.stubEnv('OXLYC_' + dir + '_DIR', path.join(tmp, dir))
  const core = await import('./core'), repository = await import('../projects/repository')
  projectId = core.createNamedProject('video test').id
  root = repository.projectDirById(projectId)!
  source = path.join(root, 'assets/imported/sample.mp4')
  fs.mkdirSync(path.dirname(source), { recursive: true })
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

function fixture() {
  const result = spawnSync(resolveFfmpegPath(), ['-hide_banner', '-loglevel', 'error', '-nostdin', '-f', 'lavfi', '-i',
    'testsrc2=size=640x360:rate=24', '-t', '3', '-an', '-c:v', 'libx264', '-crf', '14', '-threads', '2', source], { windowsHide: true })
  expect(result.status, String(result.error ?? result.stderr)).toBe(0)
  return fs.readFileSync(source)
}

function read(result: CanvasMcpResult) {
  const text = result.content?.[0]?.text
  expect(result.isError, text).not.toBe(true)
  return JSON.parse(text!)
}

it('processes current and wired videos through scoped Dopi, native and Hermes calls and delivers one verified result per retry', async () => {
  const original = fixture()
  for (const agent of ['dopi', 'codex', 'hermes']) {
    const target = scope(agent)
    const events: CanvasChatActivity[] = []
    const wire = { ...attachment(), source: { projectId, canvasId: 'canvas', nodeId: 'source' } }
    const combined = agent === 'dopi'
    const message = combined ? '压缩这个视频到 0.1 MB，缩放至 320x180，截取 0.5 到 2.5 秒' : '把这个文件弄小一点'
    release = beginCanvasAssistantTurn({ ...target, message, assetFeedback: combined ? 'independent' : agent === 'hermes' ? 'readOnly' : undefined,
      attachments: [combined ? wire : attachment()] }, event => events.push(event))
    const signal = new AbortController().signal
    const call = agent === 'hermes' ? async (name: string, args: unknown) => {
      const token = canvasScopeToken({ ...target, attachmentReader: 'hermes', toolDirectory: true })
      const response = await fetch('http://127.0.0.1:' + server!.port + '/mcp/canvas', { method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
      return (await response.json()).result as CanvasMcpResult
    } : withCanvasDirectory(() => createCanvasMcpClient(target, signal)).callTool
    const catalog = read(await call('oxlyc_canvas_directory', { topic: 'media' }))
    expect(catalog.tools.map((item: { name: string }) => item.name)).toContain(tool)
    const options = combined ? { ...args, maxWidth: 320, maxHeight: 180, startSeconds: 0.5, endSeconds: 2.5 } : args
    const run = () => call('oxlyc_canvas_run', { name: tool, arguments: options })
    const [first, retry] = await Promise.all([run(), run()])
    const file = read(first)
    expect(read(retry)).toEqual(file)
    const expectedLimit = combined ? 100_000 : Math.floor(original.length * 0.75)
    expect(file).toMatchObject({ ok: true, hasAudio: false, limitBytes: expectedLimit, path: CANVAS_FILE_PREFIX + file.fileName })
    expect(file.bytes).toBeLessThanOrEqual(expectedLimit)
    expect(isCanvasDeliveryFileName(file.fileName, true)).toBe(false)
    const absolute = resolveAssistantFile(root, file.path)
    expect(fs.statSync(absolute).size).toBe(file.bytes)
    const metadata = await probeAttachmentVideo(absolute, signal)
    expect(metadata).toMatchObject({ width: combined ? 320 : 640, height: combined ? 180 : 360, videoCodec: 'h264' })
    expect(metadata.durationSeconds).toBeCloseTo(combined ? 2 : 3, 1)
    const done = events.find(event => event.status === 'done' && event.deliveredFile)
    expect(deliveredCanvasFile(done)).toMatchObject({ projectId, fileName: file.fileName })
    expect(deliveredCanvasFile({ ...done, toolName: 'oxlyc_deliver_file' })).toBeUndefined()
    release()
  }
  expect(fs.readFileSync(source).equals(original)).toBe(true)
  expect(fs.readdirSync(path.join(root, CANVAS_FILE_PREFIX))).toHaveLength(3)
}, 30000)

it('requires a current grant and rejects wrong handles, extra paths, cuts, unwanted muting and expired calls', async () => {
  const target = scope()
  const signal = new AbortController().signal
  for (const message of ['这是什么视频？', '怎么压缩视频？', '不要压缩视频', '请压缩文案', '解释一下“把视频压缩到 3MB”']) {
    release = beginCanvasAssistantTurn({ ...target, message, attachments: [attachment()] })
    expect((await createCanvasMcpClient(target, signal).listTools()).some(t => t.name === tool), message).toBe(false)
    release()
  }
  fixture()
  release = beginCanvasAssistantTurn({ ...target, message: '压缩这个视频', attachments: [attachment()] })
  const process = (request: unknown) => processCanvasVideo(scopedCanvasParams(target, method, { request }))
  await expect(process({ attachmentId: 'other' })).rejects.toThrow('本轮')
  await expect(process({ ...args, command: 'x', path: 'other.mp4' })).rejects.toThrow()
  await expect(process({ ...args, mute: true })).rejects.toThrow('静音')
  await expect(process({ ...args, endSeconds: 1 })).rejects.toThrow('截短')
  await expect(process({ ...args, maxSizeMB: 0.001 })).rejects.toThrow('过小')
  expect(() => scopedCanvasParams({ ...target, attachmentReader: 'hermes' }, method, { request: args })).toThrow('Hermes')
  const params = scopedCanvasParams(target, method, { request: args })
  const pending = processCanvasVideo(params)
  release()
  await expect(pending).rejects.toThrow()
  await expect(processCanvasVideo(params)).rejects.toThrow()
  expect(fs.existsSync(path.join(root, CANVAS_FILE_PREFIX))).toBe(false)
}, 30000)

it('allows text-only assistants to invoke local video processing without granting image or audio analysis', () => {
  const a = attachment()
  expect(canvasVideoRequest('Compress this clip to 5 MB')).toMatchObject({ compress: true, clip: false, ceiling: 5_000_000 })
  expect(canvasVideoRequest('压缩，不要去掉音轨')).toMatchObject({ compress: true, silent: false })
  expect(canvasVideoRequest('What is in this clip?')).toBeUndefined()
  for (const message of ['把视频压小点', '把文件控制在 5MB 以内', '转成 MP4', '改为 720p', '去掉音轨', '截取开头 30 秒']) {
    expect(canvasVideoRequest(message), message).toBeDefined()
    for (const agent of ['doubao', 'doubaocli']) {
      expect(doubaoChatAttachmentError(agent, [a], message)).toBe('')
      expect(doubaoChatAttachmentError(agent, [a, { ...a, contentType: 'audio/wav' }], message)).not.toBe('')
      expect(doubaoChatAttachmentError(agent, [a], '这是什么？')).not.toBe('')
    }
  }
})
