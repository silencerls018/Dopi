import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { LanguageModelV1, LanguageModelV1StreamPart } from 'ai'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startMcpHttpServer, type McpHttpServerHandle } from '../../capabilityCore/mcpHttpServer'
import { ensureToken } from '../../capabilityCore/security'
import { readMcpPort } from '../../capabilityCore/lockfile'
import { readBoundedZip } from '../nativeCanvas/skillZip'
import { CANVAS_FILE_PREFIX } from '../../shared/assistantFiles'
import { canvasTurnAttachmentManifest, type CanvasAssistantAttachment } from '../../shared/canvasAttachments'
import { runDirectCanvasTurn } from './turn'

const fixture = vi.hoisted(() => ({ model: vi.fn() }))
vi.mock('./model', () => ({ directCanvasModel: fixture.model }))
vi.mock('electron', () => ({ app: { getPath: () => tmp, getAppPath: () => process.cwd() }, session: { defaultSession: {} } }))
vi.mock('../../systemProxy', () => ({ applySystemProxy: vi.fn(async () => {}) }))
vi.mock('../../capabilityCore/lockfile', () => ({ readLiveInstance: () => null, writeMcpPort: () => undefined, readMcpPort: vi.fn(() => null) }))

let tmp: string
let root: string
let projectId: string
let host: McpHttpServerHandle | undefined
beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'direct-canvas-'))
  for (const key of ['PROJECTS', 'SETTINGS', 'CAPABILITY']) vi.stubEnv('OXLYC_' + key + '_DIR', path.join(tmp, key))
  const { createNamedProject } = await import('../../capabilityCore/core')
  const { projectDirById } = await import('../../projects/repository')
  projectId = createNamedProject('直连测试').id
  root = projectDirById(projectId)!
  fs.mkdirSync(path.join(root, 'assets/imported'), { recursive: true })
  ensureToken()
  host = await startMcpHttpServer()
  vi.mocked(readMcpPort).mockReturnValue(host.port)
})

afterEach(async () => {
  await host?.close()
  host = undefined
  vi.mocked(readMcpPort).mockReturnValue(null)
  vi.unstubAllEnvs()
  if (path.dirname(tmp) !== path.resolve(os.tmpdir()) || !path.basename(tmp).startsWith('direct-canvas-')) throw Error('Unexpected fixture')
  fs.rmSync(tmp, { recursive: true, force: true })
})

it.each(['independent', 'readOnly'] as const)('loads the real attachment and delivers from a signed scoped workspace in %s', async assetFeedback => {
  const content = '1\n00:00:01,020 --> 00:00:03,040\n测试台词\n'
  const source = path.join(root, 'assets/imported/input.srt')
  fs.writeFileSync(source, content)
  const attachments: CanvasAssistantAttachment[] = [{ kind: 'file', id: 'sub', fileName: 'input.srt', contentType: 'application/x-subrip',
    url: 'oxlyc-local://asset/' + projectId + '/assets/imported/input.srt' }]
  const actions = [
    { name: 'oxlyc_read_chat_attachment', arguments: { attachmentId: 'sub' } },
    { name: 'oxlyc_workspace', arguments: { action: 'import', source: 'attachment', attachmentId: 'sub' } },
    { name: 'oxlyc_workspace', arguments: { action: 'write', files: [{ path: 'notes.txt', content: '共一行字幕。' }] } },
    { name: 'oxlyc_workspace', arguments: { action: 'export', fileName: '字幕资料.zip' } },
  ]
  const prompts: string[] = []
  const model: LanguageModelV1 = {
    specificationVersion: 'v1', provider: 'test', modelId: 'scripted', defaultObjectGenerationMode: undefined,
    doGenerate: async () => { throw new Error('Unexpected non-streaming request') },
    doStream: async ({ prompt }) => {
      prompts.push(JSON.stringify(prompt))
      const action = actions.shift()
      if (!action) throw new Error('Unexpected model request after delivery')
      return { stream: new ReadableStream<LanguageModelV1StreamPart>({
        start(controller) {
          controller.enqueue({ type: 'tool-call', toolCallType: 'function', toolCallId: 'work' + prompts.length,
            toolName: 'oxlyc_canvas_run', args: JSON.stringify(action) })
          controller.enqueue({ type: 'finish', finishReason: 'tool-calls', usage: { promptTokens: 20, completionTokens: 10 } })
          controller.close()
        },
      }), rawCall: { rawPrompt: null, rawSettings: {} } }
    },
  }
  fixture.model.mockReturnValue({ model })
  const onEvent = vi.fn()
  const result = await runDirectCanvasTurn({
    projectId, canvasId: 'canvas', threadId: 'thread', projectRoot: root, assetFeedback,
    message: '请把字幕文件与说明打包导出为 ZIP', attachments, hostContext: canvasTurnAttachmentManifest(attachments),
    directApi: { modelKey: 'text', vendorKey: 'direct', history: [] },
    signal: new AbortController().signal, skills: [], onEvent, onApproval: async () => false,
  })
  expect(result.text).toContain('已保存')
  expect(result.usage).toEqual({ promptTokens: 80, completionTokens: 40, totalTokens: 120 })
  expect(prompts).toHaveLength(4)
  expect(prompts[1]).toContain('00:00:01,020 --> 00:00:03,040')
  expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'canvas-activity',
    activity: expect.objectContaining({ deliveredFile: expect.objectContaining({ fileName: '字幕资料.zip', projectId }) }) }))
  const files = readBoundedZip(fs.readFileSync(path.join(root, CANVAS_FILE_PREFIX, '字幕资料.zip')))
  expect(files.map(f => f.relativePath).sort()).toEqual(['input.srt', 'notes.txt'])
  expect(fs.readFileSync(source, 'utf8')).toBe(content)
})
