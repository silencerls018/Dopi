import fs from 'node:fs'
import path from 'node:path'
import type { CoreMessage, ToolCallPart } from 'ai'
import { expect, it, vi } from 'vitest'
import { beginCanvasAssistantTurn } from '../../capabilityCore/canvasAssistantScope'
import { createNamedProject } from '../../capabilityCore/core'
import { toolFailure } from '../../capabilityCore/mcpErrors'
import { startMcpHttpServer } from '../../capabilityCore/mcpHttpServer'
import { ensureToken } from '../../capabilityCore/security'
import { readDramaDocument } from '../../dramaAssets/libraryStore'
import { projectDirById } from '../../projects/repository'
import { CANVAS_INTENT_TOOL } from '../../shared/canvasRequestIntent'
import { DRAMA_ANALYSIS_TOOL } from '../../shared/dramaAnalysisTool'
import { DramaSubmissionRepair } from '../../shared/dramaSubmissionRepair'
import { createCanvasMcpClient } from '../nativeCanvas/mcpClient'
import { providerCanvasTools } from '../nativeCanvas/providerCanvasTools'
import { CanvasOperations } from './operations'

vi.mock('electron', () => ({
  app: { getPath: () => process.env.OXLYC_SETTINGS_DIR, getAppPath: () => process.cwd() },
  session: { defaultSession: {} },
}))

const signal = new AbortController().signal
function call(toolCallId: string, params: object, name: string = DRAMA_ANALYSIS_TOOL): ToolCallPart {
  return { type: 'tool-call', toolCallId, toolName: 'oxlyc_canvas_run', args: { name, arguments: params } }
}

it('repairs a rejected draft through the desktop MCP directory and publishes exactly once', async () => {
  const scratch = path.resolve('.tmp')
  fs.mkdirSync(scratch, { recursive: true })
  const temp = fs.mkdtempSync(path.join(scratch, 'dopi-api-repair-'))
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(temp, 'settings'))
  vi.stubEnv('OXLYC_PROJECTS_DIR', path.join(temp, 'projects'))
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(temp, 'caps'))
  let release: (() => void) | undefined
  let server: Awaited<ReturnType<typeof startMcpHttpServer>> | undefined
  try {
    const projectId = createNamedProject('分段修订').id
    const projectRoot = projectDirById(projectId)!
    ensureToken()
    server = await startMcpHttpServer()
    const scope = { projectId, canvasId: 'legacy', threadId: 'repair', message: '帮我拆资产\nSC02 车厢 夜 内\n乘客捡起车票。' }
    release = beginCanvasAssistantTurn({ ...scope, agent: 'dopi' })
    const { client } = providerCanvasTools({ ...scope, agent: 'codex', projectRoot, skills: [], signal,
      onEvent: () => {}, onApproval: async () => false }, () => createCanvasMcpClient(scope, signal))
    const operations = new CanvasOperations()
    const messages: CoreMessage[] = []
    const invoke = async (...calls: ToolCallPart[]) => {
      await operations.handle(calls, messages, client, signal, false)
      const last = messages.at(-1)
      if (last?.role !== 'tool') throw new Error('Expected tool receipt')
      return JSON.parse(String(last.content[0].result))
    }
    expect(await invoke(call('check', { userQuote: '帮我拆资产', effects: ['edit'], target: '车厢清单' }, CANVAS_INTENT_TOOL)))
      .toMatchObject({ status: 'ready' })
    const start = await invoke(call('start', { action: 'start' }))
    expect(start).toMatchObject({ status: 'collecting' })
    const taskId = start.taskId, unitId = start.nextUnit.unitId
    const submit = { action: 'submit', taskId, unitId }
    const payload = { meta: { title: '车厢' }, roles: [], rows: [], assets: {
      人物资产: [], 场景资产: [], 道具资产: [['车票', '场次 02', '']] },
      scene_index: [{ sc: '02', scname: '车厢', props: ['车票'] }],
      source_check: { '02': [{ quote: '不存在的摘句', props: ['车票'] }] } }
    const failed = await invoke(call('bad', { ...submit, payload }), call('same-batch', { action: 'start' }))
    expect(failed).toMatchObject({ status: 'error', code: 'drama_repair_required', taskId, unitId,
      performed: 'draft_saved', instruction: expect.stringContaining('status.recovery') })
    expect(JSON.stringify(messages.at(-1))).toContain('review_required')
    await expect(invoke(call('replay', { ...submit, payload }))).rejects.toThrow('重复提交')
    const status = await invoke(call('status', { action: 'status', taskId }))
    expect(status).toMatchObject({ completed: 0, recovery: { revision: failed.revision, units: [{ unitId }] } })
    expect(readDramaDocument(projectRoot, projectId).revision).toBe(0)
    const fields = { source_check: { '02': [{ quote: '乘客捡起车票。', props: ['车票'] }] } }
    const repaired = await invoke(call('fixed', { ...submit, payload: { repairRevision: failed.revision, fields } }))
    expect(repaired).toMatchObject({ status: 'published', added: 1 })
    expect(readDramaDocument(projectRoot, projectId)).toMatchObject({
      revision: 1, document: { appliedAnalysisTasks: [taskId], library: { assets: [{ canonicalName: '车票' }] } },
    })
  } finally {
    release?.()
    await server?.close()
    vi.unstubAllEnvs()
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
  }
}, 30000)

it('requires an explicit, correlated host receipt even when the error text claims a saved draft', async () => {
  const taskId = 'a'.repeat(64), unitId = 'unit-1'
  const message = '本段工作稿已保存。请读取 status.recovery'
  const unknown = toolFailure(new Error(message), 'execute', false)
  expect(unknown.structuredContent).toMatchObject({ performed: 'unknown' })
  const failure = toolFailure(new DramaSubmissionRepair(message, taskId, unitId, 2, 'draft_retained', null), 'execute', false)
  const submit = { action: 'submit', taskId, unitId, payload: {} }
  const attempt = (args: object, result: object, name: string = DRAMA_ANALYSIS_TOOL) => new CanvasOperations().handle(
    [call('one', args, name)], [], { listTools: async () => [], callTool: async () => result }, signal, false)
  await expect(attempt(submit, failure)).resolves.toBeUndefined()
  const strict = { ...call('strict', submit), args: { name: DRAMA_ANALYSIS_TOOL, arguments: JSON.stringify(submit) } }
  await expect(new CanvasOperations(true).handle([strict], [], {
    listTools: async () => [], callTool: async () => failure,
  }, signal, false)).resolves.toBeUndefined()
  const ambiguous = '未收到画布操作的有效回执'
  await expect(attempt(submit, unknown)).rejects.toThrow(ambiguous)
  await expect(attempt({ ...submit, taskId: 'b'.repeat(64) }, failure)).rejects.toThrow(ambiguous)
  await expect(attempt({ ...submit, unitId: 'unit-2' }, failure)).rejects.toThrow(ambiguous)
  await expect(attempt({ ...submit, action: 'publish' }, failure)).rejects.toThrow(ambiguous)
  await expect(attempt(submit, failure, 'oxlyc_generate')).rejects.toThrow(ambiguous)
  await expect(attempt(submit, { isError: true, content: [{ type: 'text', text: JSON.stringify(failure.structuredContent) }] }))
    .rejects.toThrow(ambiguous)
})
